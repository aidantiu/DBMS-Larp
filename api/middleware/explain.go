package middleware

import (
	"context"
                        "encoding/json"
                        "fmt"
                        "net/http"

                        "github.com/aidantiu/DBMS-Larp/api/explain"
                        "github.com/jackc/pgx/v5/pgxpool"
                        "github.com/redis/go-redis/v9"
)

// ExplainConfig holds configuration for the /explain middleware.
type ExplainConfig struct {
	DatabaseURL string
	RedisAddr   string
	GlobalMode  string
	Allowlist   []string
}

// ExplainHandler is a middleware that intercepts POST /explain requests and processes them.
// It validates the request, enforces rate limiting, executes the EXPLAIN query, and returns results.
func ExplainHandler(databaseURL, redisAddr, globalMode string) func(http.Handler) http.Handler {
	// Use the explain package's config for allowlist
	cfg := explain.NewConfig()
	cfg.DatabaseURL = databaseURL
	cfg.RedisAddr = redisAddr
	cfg.GlobalMode = globalMode

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Only handle POST /explain
			if r.Method != http.MethodPost || r.URL.Path != "/explain" {
				next.ServeHTTP(w, r)
				return
			}

			// Rate limiting is handled within the explain handler logic
			// Parse request body
			var req explain.explainRequest
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				writeJSONError(w, http.StatusBadRequest, "invalid request body")
				return
			}

			// Execute the explain logic
			plan, queryTimeMs, err := explain.runExplainRequest(cfg, req)
			if err != nil {
				writeJSONError(w, http.StatusBadRequest, err.Error())
				return
			}

			// Return the plan
			writeJSON(w, http.StatusOK, explain.explainResponse{Plan: plan, QueryTimeMs: queryTimeMs})
		})
	}
}

// writeJSONError writes a JSON error response.
func writeJSONError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// writeJSON writes a JSON response.
func writeJSON(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}