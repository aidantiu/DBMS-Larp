package middleware

import "net/http"

// Valid steps per OpenAPI ApiMode enum. A9 is skipped (ADR-0019) and rejected.
var validModes = map[string]bool{
	"A0": true, "A1": true, "A1b": true, "A2": true, "A3": true, "A4": true,
	"A5": true, "A6": true, "A7": true, "A8": true, "A8b": true,
	"A10": true, "A11": true, "A12": true, "A13": true,
}

var modeAliases = map[string]string{
	"1": "A0",
	"2": "A11",
	"3": "A13",
}

// NormalizeMode resolves aliases and validates step IDs.
// Returns ("", false) for anything invalid, including A9.
func NormalizeMode(raw string) (string, bool) {
	if step, ok := modeAliases[raw]; ok {
		return step, true
	}
	if validModes[raw] {
		return raw, true
	}
	return "", false
}

// Mode resolves X-DB-Mode, else the global default (step 5). Invalid values get 400.
func Mode(globalDefault string) func(http.Handler) http.Handler {
	fallback, ok := NormalizeMode(globalDefault)
	if !ok {
		fallback = "A0"
	}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			raw := r.Header.Get("X-DB-Mode")
			if raw == "" {
				next.ServeHTTP(w, r.WithContext(contextWithMode(r.Context(), fallback)))
				return
			}
			step, valid := NormalizeMode(raw)
			if !valid {
				writeJSONError(w, http.StatusBadRequest, "invalid X-DB-Mode")
				return
			}
			next.ServeHTTP(w, r.WithContext(contextWithMode(r.Context(), step)))
		})
	}
}
