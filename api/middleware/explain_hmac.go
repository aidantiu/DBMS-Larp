package middleware

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

const (
	maxSkew        = 300 * time.Second
	nonceRetention = 10 * time.Minute
	maxBodyBytes   = 1 << 20
	nonceLen       = 32
	sigPrefix      = "sha256="
)

type authResult int

const (
	authOK authResult = iota
	authUnauthorized
	authTooLarge
	authBusy
)

// sign returns "sha256=<hex>" over timestamp\nnonce\nMETHOD\npath\nbody.
func sign(key []byte, ts, nonce, method, path string, body []byte) string {
	m := hmac.New(sha256.New, key)
	m.Write([]byte(ts + "\n" + nonce + "\n" + method + "\n" + path + "\n"))
	m.Write(body)
	return sigPrefix + hex.EncodeToString(m.Sum(nil))
}

func isLowerHex(s string, n int) bool {
	if len(s) != n {
		return false
	}
	for _, c := range []byte(s) {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func parseTimestamp(s string) (int64, bool) {
	if len(s) == 0 || len(s) > 12 {
		return 0, false
	}
	for _, c := range []byte(s) {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	sec, err := strconv.ParseInt(s, 10, 64)
	return sec, err == nil
}

// nonceCache remembers accepted nonces. An entry is kept until both
// retention has elapsed since acceptance and its timestamp has left the skew
// window, so a replay can never be accepted while the timestamp is still valid.
type nonceCache struct {
	mu  sync.Mutex
	max int
	m   map[string]time.Time // nonce -> expiry
}

func newNonceCache(max int) *nonceCache {
	return &nonceCache{max: max, m: map[string]time.Time{}}
}

// reserve atomically records nonce. It returns authOK on success,
// authUnauthorized if the nonce is already held, and authBusy if the cache is
// full of unexpired entries.
func (c *nonceCache) reserve(nonce string, ts time.Time, now time.Time) authResult {
	c.mu.Lock()
	defer c.mu.Unlock()
	if exp, ok := c.m[nonce]; ok && !now.After(exp) {
		return authUnauthorized
	}
	if _, ok := c.m[nonce]; !ok && len(c.m) >= c.max {
		for k, exp := range c.m {
			if now.After(exp) {
				delete(c.m, k)
			}
		}
		if len(c.m) >= c.max {
			return authBusy
		}
	}
	exp := now.Add(nonceRetention)
	if w := ts.Add(maxSkew); w.After(exp) {
		exp = w
	}
	c.m[nonce] = exp
	return authOK
}

// authenticate verifies the request and returns its body. Order: header
// format, body bound, timestamp window, HMAC, then nonce reservation.
func (s *server) authenticate(r *http.Request) ([]byte, authResult) {
	tsHdr := r.Header.Get("X-Timestamp")
	nonce := r.Header.Get("X-Nonce")
	got := r.Header.Get("X-Signature")
	sec, ok := parseTimestamp(tsHdr)
	if !ok || !isLowerHex(nonce, nonceLen) ||
		len(got) != len(sigPrefix)+sha256.Size*2 || got[:len(sigPrefix)] != sigPrefix ||
		!isLowerHex(got[len(sigPrefix):], sha256.Size*2) {
		return nil, authUnauthorized
	}
	now := s.now()
	ts := time.Unix(sec, 0)
	d := now.Sub(ts)
	if d < 0 {
		d = -d
	}
	if d > maxSkew {
		return nil, authUnauthorized
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
	if err != nil {
		return nil, authUnauthorized
	}
	if len(body) > maxBodyBytes {
		return nil, authTooLarge
	}
	want := sign(s.cfg.key, tsHdr, nonce, r.Method, r.URL.Path, body)
	if !hmac.Equal([]byte(got), []byte(want)) {
		return nil, authUnauthorized
	}
	if res := s.nonces.reserve(nonce, ts, now); res != authOK {
		return nil, res
	}
	return body, authOK
}

// HMAC middleware verifies HMAC-signed requests with 10-minute replay protection.
// It checks for X-Timestamp, X-Nonce, and X-Signature headers, validates the
// HMAC signature, enforces timestamp skew limits, and maintains a nonce cache
// to prevent replay attacks.
func HMACMiddleware(next http.Handler, key []byte, maxNonces int) http.Handler {
	c := newNonceCache(maxNonces)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tsHdr := r.Header.Get("X-Timestamp")
		nonce := r.Header.Get("X-Nonce")
		got := r.Header.Get("X-Signature")

		// Parse and validate timestamp
		sec, ok := parseTimestamp(tsHdr)
		if !ok {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid timestamp"})
			return
		}
		ts := time.Unix(sec, 0)

		// Validate nonce format
		if !isLowerHex(nonce, nonceLen) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid nonce"})
			return
		}

		// Validate signature format
		if len(got) != len(sigPrefix)+sha256.Size*2 || got[:len(sigPrefix)] != sigPrefix {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid signature format"})
			return
		}
		if !isLowerHex(got[len(sigPrefix):], sha256.Size*2) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid signature hex"})
			return
		}

		// Check timestamp skew
		now := time.Now()
		d := now.Sub(ts)
		if d < 0 {
			d = -d
		}
		if d > maxSkew {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "timestamp skew exceeds limit"})
			return
		}

		// Read and validate body
		body, err := io.ReadAll(io.LimitReader(r.Body, maxBodyBytes+1))
		if err != nil {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "failed to read body"})
			return
		}
		if len(body) > maxBodyBytes {
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request body too large"})
			return
		}

		// Compute expected signature
		want := sign(key, tsHdr, nonce, r.Method, r.URL.Path, body)
		if !hmac.Equal([]byte(got), []byte(want)) {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid HMAC signature"})
			return
		}

		// Reserve nonce to prevent replay
		if res := c.reserve(nonce, ts, now); res != authOK {
			status := http.StatusUnauthorized
			msg := "unauthorized"
			if res == authBusy {
				status = http.StatusServiceUnavailable
				msg = "nonce cache full"
			} else {
				status = http.StatusUnauthorized
				msg = "replay attack detected"
			}
			writeJSON(w, status, map[string]string{"error": msg})
			return
		}

		// Set context values for downstream handlers
		ctx := r.Context()
		ctx = contextWithRequestID(ctx, nonce)
		ctx = contextWithTiming(ctx, &Timing{})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// writeJSON writes a JSON error response.
func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}