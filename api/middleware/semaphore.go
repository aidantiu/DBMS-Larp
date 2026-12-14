package middleware

import (
	"net/http"
	"time"
)

// Mode1Semaphore caps Mode 1 / A0 at 40 concurrent requests (step 6).
// Wait time is recorded in the request Timing as `queue`.
func Mode1Semaphore(next http.Handler) http.Handler {
	sem := make(chan struct{}, 40)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if ModeFromContext(r.Context()) != "A0" {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		select {
		case sem <- struct{}{}:
			timingFromContext(r.Context()).recordQueue(time.Since(start))
			defer func() { <-sem }()
			next.ServeHTTP(w, r)
		case <-r.Context().Done():
			timingFromContext(r.Context()).recordQueue(time.Since(start))
			writeJSONError(w, http.StatusRequestTimeout, "request cancelled while waiting")
		}
	})
}
