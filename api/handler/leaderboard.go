package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/aidantiu/DBMS-Larp/api/match"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/rank"
	"github.com/aidantiu/DBMS-Larp/api/store"
)

// Conns hands out a connection for a step; *store.Store implements it.
type Conns interface {
	Conn(ctx context.Context, step string) (store.DB, func(), error)
}

// Leaderboard serves Daniel's endpoints: exact ranks and match ingestion.
type Leaderboard struct {
	conns Conns
	ids   match.IDs
}

// NewLeaderboard builds the handlers. conns may be nil when DATABASE_URL is
// unset; every route then answers 503.
func NewLeaderboard(conns Conns, ids match.IDs) *Leaderboard {
	return &Leaderboard{conns: conns, ids: ids}
}

// RegisterRoutes registers the leaderboard routes behind Identity and Mode.
func (l *Leaderboard) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /servers/{serverId}/leaderboard", l.Top)
	mux.HandleFunc("GET /servers/{serverId}/players/{userId}/rank", l.PlayerRank)
	mux.HandleFunc("POST /matches", l.Ingest)
}

type rankedPlayerJSON struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Rank int64  `json:"rank"`
	MMR  int    `json:"mmr"`
}

// Top handles GET /servers/{serverId}/leaderboard?limit=1..100.
func (l *Leaderboard) Top(w http.ResponseWriter, r *http.Request) {
	server, ok := pathInt64(w, r, "serverId")
	if !ok {
		return
	}
	limit, ok := queryInt(w, r, "limit", 100, 1, 100)
	if !ok {
		return
	}
	db, done, step, ok := l.conn(w, r)
	if !ok {
		return
	}
	defer done()
	svc, err := rank.New(db, step)
	if err != nil {
		l.fail(w, err)
		return
	}
	top, err := svc.Top(r.Context(), server, limit)
	if err != nil {
		l.fail(w, err)
		return
	}
	if len(top) == 0 && !serverExists(r.Context(), db, server) {
		writeError(w, http.StatusNotFound, "server not found")
		return
	}
	out := make([]rankedPlayerJSON, len(top))
	for i, p := range top {
		out[i] = rankedPlayerJSON{ID: strconv.FormatInt(p.UserID, 10), Name: p.Name, Rank: p.Rank, MMR: p.MMR}
	}
	writeJSON(w, http.StatusOK, map[string]any{"players": out})
}

// PlayerRank handles GET /servers/{serverId}/players/{userId}/rank.
func (l *Leaderboard) PlayerRank(w http.ResponseWriter, r *http.Request) {
	server, ok := pathInt64(w, r, "serverId")
	if !ok {
		return
	}
	user, ok := pathInt64(w, r, "userId")
	if !ok {
		return
	}
	db, done, step, ok := l.conn(w, r)
	if !ok {
		return
	}
	defer done()
	svc, err := rank.New(db, step)
	if err != nil {
		l.fail(w, err)
		return
	}
	rk, found, err := svc.RankOf(r.Context(), server, user)
	if err != nil {
		l.fail(w, err)
		return
	}
	if !found {
		writeError(w, http.StatusNotFound, "player has no rank in this server")
		return
	}
	var name string
	if err := db.QueryRow(r.Context(), `SELECT name FROM users WHERE id = $1;`, user).Scan(&name); err != nil {
		l.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, rankedPlayerJSON{ID: strconv.FormatInt(user, 10), Name: name, Rank: rk.Rank, MMR: rk.MMR})
}

// Ingest handles POST /matches with a required Idempotency-Key.
func (l *Leaderboard) Ingest(w http.ResponseWriter, r *http.Request) {
	key := r.Header.Get("Idempotency-Key")
	if key == "" {
		writeError(w, http.StatusBadRequest, "Idempotency-Key header is required")
		return
	}
	var req match.Request
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if _, err := req.Validate(); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	db, done, step, ok := l.conn(w, r)
	if !ok {
		return
	}
	defer done()
	res, replay, err := match.Ingest(r.Context(), db, l.ids, step, key, req)
	if err != nil {
		l.fail(w, err)
		return
	}
	code := http.StatusCreated
	if replay {
		code = http.StatusOK
	}
	writeJSON(w, code, res)
}

// conn resolves the step and borrows a connection whose time counts as db time.
func (l *Leaderboard) conn(w http.ResponseWriter, r *http.Request) (store.DB, func(), string, bool) {
	step := middleware.ModeFromContext(r.Context())
	kind, err := rank.KindFor(step)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid X-DB-Mode")
		return nil, nil, "", false
	}
	if kind == rank.Redis {
		writeError(w, http.StatusServiceUnavailable, rank.ErrModeUnavailable.Error())
		return nil, nil, "", false
	}
	if l.conns == nil {
		writeError(w, http.StatusServiceUnavailable, "database not configured")
		return nil, nil, "", false
	}
	t := middleware.TimingFromContext(r.Context())
	start := time.Now()
	db, done, err := l.conns.Conn(r.Context(), step)
	t.DBMs += msSince(start) // A0's connection setup is part of its cost
	if err != nil {
		l.fail(w, err)
		return nil, nil, "", false
	}
	return timedDB{DB: db, t: t}, done, step, true
}

// fail maps domain and Postgres errors to the contract's status codes.
func (l *Leaderboard) fail(w http.ResponseWriter, err error) {
	var pgErr *pgconn.PgError
	switch {
	case errors.Is(err, match.ErrInvalid):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, match.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, match.ErrConflict):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, rank.ErrModeUnavailable):
		writeError(w, http.StatusServiceUnavailable, err.Error())
	case errors.As(err, &pgErr) && pgErr.Code == "23503": // foreign key: unknown server or user
		writeError(w, http.StatusNotFound, "server or player not found")
	case errors.As(err, &pgErr) && (pgErr.Code == "40P01" || pgErr.Code == "40001"):
		log.Printf("leaderboard: %s %s", pgErr.Code, pgErr.Message) // counted against the zero-deadlock rule
		writeError(w, http.StatusServiceUnavailable, "transaction aborted, retry with the same Idempotency-Key")
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, context.Canceled):
		writeError(w, http.StatusServiceUnavailable, "request timed out")
	default:
		log.Printf("leaderboard: %v", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func serverExists(ctx context.Context, db store.DB, server int64) bool {
	var one int
	return db.QueryRow(ctx, `SELECT 1 FROM servers WHERE id = $1;`, server).Scan(&one) == nil
}

func pathInt64(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	s, ok := pathID(w, r, name)
	if !ok {
		return 0, false
	}
	v, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid "+name)
		return 0, false
	}
	return v, true
}

func msSince(t time.Time) float64 { return float64(time.Since(t).Microseconds()) / 1000 }

// timedDB adds every statement's duration to the request's db timing.
type timedDB struct {
	store.DB
	t *middleware.Timing
}

func (d timedDB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	start := time.Now()
	rows, err := d.DB.Query(ctx, sql, args...)
	if err != nil {
		d.t.DBMs += msSince(start)
		return rows, err
	}
	return &timedRows{Rows: rows, start: start, t: d.t}, nil
}

func (d timedDB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	rows, err := d.Query(ctx, sql, args...)
	return timedRow{rows: rows, err: err}
}

func (d timedDB) Begin(ctx context.Context) (pgx.Tx, error) {
	start := time.Now()
	tx, err := d.DB.Begin(ctx)
	d.t.DBMs += msSince(start)
	if err != nil {
		return nil, err
	}
	return &timedTx{Tx: tx, t: d.t}, nil
}

type timedRows struct {
	pgx.Rows
	start  time.Time
	t      *middleware.Timing
	closed bool
}

func (r *timedRows) Close() {
	r.Rows.Close()
	if !r.closed {
		r.closed = true
		r.t.DBMs += msSince(r.start)
	}
}

func (r *timedRows) Next() bool {
	if r.Rows.Next() {
		return true
	}
	r.Close()
	return false
}

// timedRow mirrors pgx's QueryRow semantics on top of timed Query.
type timedRow struct {
	rows pgx.Rows
	err  error
}

func (r timedRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	defer r.rows.Close()
	if !r.rows.Next() {
		if err := r.rows.Err(); err != nil {
			return err
		}
		return pgx.ErrNoRows
	}
	if err := r.rows.Scan(dest...); err != nil {
		return err
	}
	r.rows.Close()
	return r.rows.Err()
}

// timedTx times statements inside a transaction, including commit.
type timedTx struct {
	pgx.Tx
	t *middleware.Timing
}

func (x *timedTx) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return timedDB{DB: txDB{x.Tx}, t: x.t}.Query(ctx, sql, args...)
}

func (x *timedTx) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return timedDB{DB: txDB{x.Tx}, t: x.t}.QueryRow(ctx, sql, args...)
}

func (x *timedTx) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	start := time.Now()
	tag, err := x.Tx.Exec(ctx, sql, args...)
	x.t.DBMs += msSince(start)
	return tag, err
}

func (x *timedTx) Commit(ctx context.Context) error {
	start := time.Now()
	err := x.Tx.Commit(ctx)
	x.t.DBMs += msSince(start)
	return err
}

// txDB adapts pgx.Tx to store.DB for timedDB's Query path.
type txDB struct{ pgx.Tx }

func (t txDB) Begin(ctx context.Context) (pgx.Tx, error) { return t.Tx.Begin(ctx) }
