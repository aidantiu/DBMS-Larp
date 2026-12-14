package middleware

import "net/http"

// CORS allows only the configured frontend origin (step 3).
// Requests from any other origin get no CORS headers; preflight then fails in the browser.
func CORS(origin string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqOrigin := r.Header.Get("Origin")
			if origin != "" && reqOrigin == origin {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Add("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-User-Id, X-DB-Mode, X-Request-ID")
				w.Header().Set("Access-Control-Expose-Headers", "Server-Timing, X-Query-Time-Ms, X-Request-ID")
			}
			if r.Method == http.MethodOptions {
				if origin != "" && reqOrigin == origin {
					w.WriteHeader(http.StatusOK)
				} else {
					w.WriteHeader(http.StatusForbidden)
				}
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
