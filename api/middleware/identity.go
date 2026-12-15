package middleware

import (
	"net/http"
	"regexp"
)

// OpenAPI Id: positive signed-int64 Snowflake in decimal.
var userIDRegex = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)

// Identity requires a valid-format X-User-Id (step 4). Existence checks in the DB arrive with the Dec 15 identity work;
// this demo header is impersonation, not authentication.
func Identity(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		userID := r.Header.Get("X-User-Id")
		if userID == "" || !userIDRegex.MatchString(userID) {
			writeJSONError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next.ServeHTTP(w, r.WithContext(contextWithUserID(r.Context(), userID)))
	})
}
