package middleware

import (
	"log/slog"
	"net/http"
	"os"
	"runtime/debug"
)

// Recovery catches panics, logs the stack, and returns a JSON 500 (step 2).
func Recovery(next http.Handler) http.Handler {
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if err := recover(); err != nil {
				logger.Error("panic recovered",
					"request_id", RequestIDFromContext(r.Context()),
					"error", err,
					"stack", string(debug.Stack()),
				)
				writeJSONError(w, http.StatusInternalServerError, "internal server error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}
