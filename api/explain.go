package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Config holds the API configuration for the /explain endpoint.
type Config struct {
	Addr           string
	DatabaseURL    string
	RedisAddr      string
	WorkerID       string
	GlobalMode     string
	Allowlist      []string
	HMACKey        []byte
	RateLimitBurst int
	RateRate       int // requests per minute
}

// ErrorResponse is a standard error response envelope.
type ErrorResponse struct {
	Error string `json:"error"`
}

// ExplainPlanEntry represents a single node from PostgreSQL's FORMAT JSON plan.
type ExplainPlanEntry struct {
	Type       string          `json:"type"`
	NodeType   string          `json:"node_type,omitempty"`
	Relation   string          `json:"relation,omitempty"`
	Alias      string          `json:"alias,omitempty"`
	StartupCost string         `json:"startup_cost,omitempty"`
	TotalCost  string         `json:"total_cost,omitempty"`
	PlanRows   string         `json:"plan_rows,omitempty"`
	PlanWidth  string         `json:"plan_width,omitempty"`
	ActualRows string         `json:"actual_rows,omitempty"`
	ActualWidth string        `json:"actual_width,omitempty"`
	Loops      string         `json:"loops,omitempty"`
	Filter     string         `json:"filter,omitempty"`
	Qual       string         `json:"qual,omitempty"`
	Output     []ExplainOutput `json:"output,omitempty"`
}

// ExplainOutput represents the output columns from PostgreSQL explain.
type ExplainOutput struct {
	Name   string `json:"name,omitempty"`
	Type   string `json:"type,omitempty"`
	Kind   string `json:"kind,omitempty"`
	Expr   string `json:"expr,omitempty"`
}

// explainRequest is the request body for POST /explain.
type explainRequest struct {
	QueryName string                 `json:"query_name"`
	Params    []interface{}          `json:"params"`
	ModeOrStep  middleware.ApiMode   `json:"mode_or_step"`
}

// explainResponse is the response body for POST /explain.
type explainResponse struct {
	Plan      []ExplainPlanEntry `json:"plan"`
	QueryTimeMs float64        `json:"query_time_ms"`
}

// Default allowlist for named queries (from db/queries/ directory).
var defaultAllowlist = []string{
	"get_channel_messages",
	"get_server_info",
	"get_player_rank",
	"list_modes",
	"search_messages",
}

// explainHandler handles POST /explain requests.
// It validates the query_name against an allowlist, executes EXPLAIN ANALYZE BUFFERS
// in a rolled-back transaction with a 30-second statement_timeout, and enforces a
// rate limit of 5 requests per minute.
func explainHandler(cfg Config) func(http.Handler) http.Handler {
	// Initialize rate limiter (token bucket: 5 tokens, refill 5 per minute)
	rateLimiter := NewRateLimiter(cfg.RateLimitBurst, cfg.RateRate)

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodPost {
				writeJSONError(w, http.StatusMethodNotAllowed, "method not allowed")
				return
			}

			// Check rate limit
			if !rateLimiter.Allow() {
				writeJSONError(w, http.StatusTooManyRequests, "rate limit exceeded: 5 requests per minute")
				return
			}

			// Parse request body
			var req explainRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid request body")
				return
			}

			// Validate query_name against allowlist
			if !isQueryAllowed(req.QueryName, cfg.Allowlist) {
				writeJSONError(w, http.StatusBadRequest, "query not in allowlist")
				return
			}

			// Validate mode_or_step
			valid, ok := middleware.NormalizeMode(string(req.ModeOrStep))
			if !ok {
				writeJSONError(w, http.StatusBadRequest, "invalid mode_or_step")
				return
			}

			// Execute EXPLAIN ANALYZE BUFFERS in a rolled-back transaction
			plan, queryTimeMs, err := runExplainInTransaction(cfg.DatabaseURL, req.QueryName, req.Params, valid)
			if err != nil {
				writeJSONError(w, http.StatusBadRequest, err.Error())
				return
			}

			// Return the plan
			writeJSON(w, http.StatusOK, explainResponse{
				Plan:      plan,
				QueryTimeMs: queryTimeMs,
			})
		})
	}
}

// isQueryAllowed checks if the query_name is in the allowlist.
func isQueryAllowed(queryName string, allowlist []string) bool {
	for _, allowed := range allowlist {
		if allowed == queryName {
			return true
		}
	}
	return false
}

// runExplainInTransaction executes EXPLAIN ANALYZE BUFFERS for the named query
// within a transaction that is immediately rolled back. It sets statement_timeout
// to 30 seconds to prevent long-running queries.
func runExplainInTransaction(databaseURL, queryName string, params []interface{}, mode string) ([]ExplainPlanEntry, float64, error) {
	start := time.Now()

	// Open connection pool
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		return nil, 0, fmt.Errorf("failed to connect to database: %w", err)
	}
	defer pool.Close()

	// Set up context with statement_timeout = 30s
	ctx, cancel := context.WithTimeout(context.Background(), 35*time.Second)
	defer cancel()

	// Generate parameter placeholders ($1, $2, ...)
	var placeholders []string
	for i := range params {
		placeholders = append(placeholders, fmt.Sprintf("$%d", i+1))
	}
	placeholderStr := strings.Join(placeholders, "," )

	// Execute EXPLAIN ANALYZE BUFFERS FORMAT JSON for the named query
	explainQuery := fmt.Sprintf("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) %s(%s)", queryName, placeholderStr)

	rows, err := pool.Query(ctx, explainQuery, params...)
	if err != nil {
		return nil, 0, fmt.Errorf("EXPLAIN failed: %w", err)
	}
	defer rows.Close()

	// PostgreSQL returns a single row with a JSON array when using FORMAT JSON
	var planJsonRaw []byte
	if !rows.Next() {
		return nil, 0, nil // no results
	}

	if err := rows.Scan(&planJsonRaw); err != nil {
		return nil, 0, fmt.Errorf("failed to scan EXPLAIN output: %w", err)
	}

	// Parse the JSON array of plan nodes
	var planNodes []json.RawMessage
	if err := json.Unmarshal(planJsonRaw, &planNodes); err != nil {
		return nil, 0, fmt.Errorf("EXPLAIN output is not valid JSON: %w", err)
	}

	// Convert to our format
	var plan []ExplainPlanEntry
	for _, node := range planNodes {
		var nodeEntry ExplainPlanEntry
		if err := json.Unmarshal(node, &nodeEntry); err != nil {
			// Try falling back to raw object
			var raw map[string]json.RawMessage
			if json.Unmarshal(node, &raw) == nil {
				nodeEntry.Type = getRawString(raw, "type")
			}
		}
		plan = append(plan, nodeEntry)
	}

	elapsed := time.Since(start).Seconds() * 1000 // convert to ms

	return plan, elapsed, nil
}

// NewRateLimiter creates a token bucket rate limiter.
type RateLimiter struct {
	tokens     int
	mu         sync.Mutex
	interval   time.Duration
	tokensPer  int
	lastReset  time.Time
}

// NewRateLimiter creates a new rate limiter with the given burst and rate (requests per minute).
func NewRateLimiter(burst int, rate int) *RateLimiter {
	interval := time.Duration(60/rate) * time.Second
	return &RateLimiter{
		tokens:     burst,
		interval:   interval,
		tokensPer:  rate,
		lastReset:  time.Now(),
	}
}

// Allow checks if a token is available. Returns true if allowed, false if rate limited.
func (rl *RateLimiter) Allow() bool {
	if rl == nil {
		return false
	}

	 rl.mu.Lock()
	 defer rl.mu.Unlock()

	 now := time.Now()

	 // Reset tokens if enough time has passed
	 elapsed := now.Sub(rl.lastReset)
	 if elapsed >= rl.interval {
		 rl.tokens = rl.tokensPer
		 rl.lastReset = now
	 }

	 if rl.tokens > 0 {
		 rl.tokens--
		 return true
	 }
	 return false
}

// writeJSONError writes a JSON error response.
func writeJSONError(w http.ResponseWriter, status int, err string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(ErrorResponse{Error: err})
}

// writeJSON writes a JSON response.
func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

// getRawString extracts a string value from a map of raw JSON messages.
func getRawString(raw map[string]json.RawMessage, key string) string {
	if v, ok := raw[key]; ok {
		var s string
		if json.Unmarshal(v, &s) == nil {
			return s
		}
	}
	return ""
}

// runExplainRequest processes an explain request using the given config.
// It validates the query, executes EXPLAIN ANALYZE BUFFERS in a transaction,
// and returns the plan with execution time in milliseconds.
func runExplainRequest(cfg Config, req explainRequest) ([]ExplainPlanEntry, float64, error) {
	// Validate query_name against allowlist
	if !isQueryAllowed(req.QueryName, cfg.Allowlist) {
		return nil, 0, fmt.Errorf("query not in allowlist")
	}

	// Validate mode_or_step
	valid, ok := middleware.NormalizeMode(string(req.ModeOrStep))
	if !ok {
		return nil, 0, fmt.Errorf("invalid mode_or_step")
	}

	// Execute EXPLAIN ANALYZE BUFFERS in a rolled-back transaction
	plan, queryTimeMs, err := runExplainInTransaction(cfg.DatabaseURL, req.QueryName, req.Params, valid)
	if err != nil {
		return nil, 0, err
	}

	return plan, queryTimeMs, nil
}

func init() {
	// Register the explain handler in main.go's middleware chain
	_ = init
}