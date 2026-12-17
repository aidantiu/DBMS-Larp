package explain

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

const (
	statementTimeout = "30s"
	// lockTimeout stops write-query plans from queueing behind live traffic's row locks.
	lockTimeout  = "5s"
	ratePerMin   = 5
	maxBodyBytes = 64 << 10
)

// Executor runs EXPLAIN for one statement and returns PostgreSQL's FORMAT JSON plan.
type Executor interface {
	Explain(ctx context.Context, sql string, args []any) ([]byte, error)
}

// Only the handler sets this after the allowlist has validated the server ID.
// Fixture setup SQL is deliberately not part of the browser-facing contract.
type ratingLockServerKey struct{}

// ratingWriteQueries take the A11 server lock before planning. A test walks the
// manifest so a new player_ratings writer cannot be left out of this set.
var ratingWriteQueries = map[string]bool{"rating_lock": true, "rating_update": true}

// Handler serves POST /explain. Mount it behind the Identity and Mode middleware.
type Handler struct {
	reg    *Registry
	exec   Executor // nil when DATABASE_URL is unset
	limit  *limiter
	logger *slog.Logger
}

// NewHandler builds the handler. exec may be nil, in which case valid requests get 503.
func NewHandler(reg *Registry, exec Executor) *Handler {
	return &Handler{
		reg:    reg,
		exec:   exec,
		limit:  &limiter{now: time.Now},
		logger: slog.New(slog.NewJSONHandler(os.Stderr, nil)),
	}
}

type request struct {
	QueryName  string            `json:"query_name"`
	Params     []json.RawMessage `json:"params"`
	ModeOrStep string            `json:"mode_or_step"`
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	var req request
	if err := dec.Decode(&req); err != nil || dec.More() {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.QueryName == "" || req.Params == nil || req.ModeOrStep == "" {
		writeError(w, http.StatusBadRequest, "query_name, params and mode_or_step are required")
		return
	}
	step, ok := middleware.NormalizeMode(req.ModeOrStep)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid mode_or_step")
		return
	}
	stmt, args, err := h.reg.resolve(req.QueryName, step, req.Params)
	switch {
	case errors.Is(err, errUnknownQuery), errors.Is(err, errNoVariant):
		writeError(w, http.StatusNotFound, err.Error())
		return
	case err != nil:
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if h.exec == nil {
		writeError(w, http.StatusServiceUnavailable, "database not configured")
		return
	}
	explainCtx := r.Context()
	if ratingWriteQueries[req.QueryName] {
		if len(args) == 0 {
			writeError(w, http.StatusInternalServerError, "invalid rating query lock configuration")
			return
		}
		serverID, ok := args[0].(int64)
		if !ok {
			writeError(w, http.StatusInternalServerError, "invalid rating query lock configuration")
			return
		}
		explainCtx = context.WithValue(explainCtx, ratingLockServerKey{}, serverID)
	}
	if !h.limit.allow() {
		w.Header().Set("Retry-After", "60")
		writeError(w, http.StatusTooManyRequests, "explain is limited to 5 requests per minute")
		return
	}

	start := time.Now()
	plan, err := h.exec.Explain(explainCtx, stmt, args)
	middleware.TimingFromContext(r.Context()).DBMs = float64(time.Since(start).Microseconds()) / 1000
	if err != nil {
		status, msg := classify(err)
		h.logger.Error("explain failed",
			"request_id", middleware.RequestIDFromContext(r.Context()),
			"query_name", req.QueryName, "step", step, "error", err)
		writeError(w, status, msg)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(plan)
}

// classify maps database errors to client-safe statuses without leaking details.
func classify(err error) (int, string) {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch {
		case pgErr.Code == "57014" || pgErr.Code == "55P03": // statement or lock timeout
			return http.StatusServiceUnavailable, "plan timed out"
		case len(pgErr.Code) == 5 && pgErr.Code[:2] == "22": // data exception: bad parameter value
			return http.StatusBadRequest, "parameter rejected by database"
		}
	}
	return http.StatusInternalServerError, "explain failed"
}

func writeError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// limiter admits at most ratePerMin requests in any rolling minute, across all callers.
type limiter struct {
	now  func() time.Time
	mu   sync.Mutex
	hits []time.Time
}

func (l *limiter) allow() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	cutoff := now.Add(-time.Minute)
	kept := l.hits[:0]
	for _, t := range l.hits {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	l.hits = kept
	if len(l.hits) >= ratePerMin {
		return false
	}
	l.hits = append(l.hits, now)
	return true
}

// PgExecutor runs plans on its own one-connection pool, so /explain never takes
// a connection from application traffic.
type PgExecutor struct{ pool *pgxpool.Pool }

// NewPgExecutor connects a dedicated single-connection pool to databaseURL.
func NewPgExecutor(ctx context.Context, databaseURL string) (*PgExecutor, error) {
	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	cfg.MaxConns = 1
	cfg.ConnConfig.RuntimeParams["application_name"] = "dbms-api-explain"
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	return &PgExecutor{pool: pool}, nil
}

// Close releases the pool.
func (e *PgExecutor) Close() { e.pool.Close() }

// Explain runs EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) and always rolls back,
// because ANALYZE executes the statement, including writes.
func (e *PgExecutor) Explain(ctx context.Context, sql string, args []any) ([]byte, error) {
	tx, err := e.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()

	if _, err := tx.Exec(ctx, "SET LOCAL statement_timeout = '"+statementTimeout+"'"); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, "SET LOCAL lock_timeout = '"+lockTimeout+"'"); err != nil {
		return nil, err
	}
	if serverID, ok := ctx.Value(ratingLockServerKey{}).(int64); ok {
		// A no-op before physical A11, and required by A11's guard even when
		// the request selects an earlier rating query variant. Take this before
		// EXPLAIN ANALYZE can lock any player rows. Rollback releases it too.
		if _, err := tx.Exec(ctx, "SELECT lock_rating_server($1)", serverID); err != nil {
			return nil, err
		}
	}
	var plan []byte
	// sql comes only from the allowlisted manifest files; client values are bound args.
	if err := tx.QueryRow(ctx, "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+sql, args...).Scan(&plan); err != nil {
		return nil, err
	}
	return bytes.TrimSpace(plan), nil
}
