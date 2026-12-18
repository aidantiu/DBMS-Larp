package middleware

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// Operator signing for POST /explain: the same three-header protocol the runner
// verifies (loadtest/runner/auth.go, ADR-0026/0027), keyed by EXPLAIN_HMAC_KEY.
// The operator gateway signs; browsers never hold the key.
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

// reserve atomically records nonce. It returns authOK on success,
// authUnauthorized if the nonce is already held, and authBusy if the cache is
// full of unexpired entries (a valid entry is never evicted).
func (c *nonceCache) reserve(nonce string, ts, now time.Time) authResult {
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

type signedRequests struct {
	key    []byte
	nonces *nonceCache
	now    func() time.Time
}

// authenticate verifies the request and returns its body. Order: header
// format, timestamp window, body bound, HMAC, then nonce reservation, so no
// cache entry is allocated for an unauthenticated request.
func (s *signedRequests) authenticate(r *http.Request) ([]byte, authResult) {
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
	want := sign(s.key, tsHdr, nonce, r.Method, r.URL.Path, body)
	if !hmac.Equal([]byte(got), []byte(want)) {
		return nil, authUnauthorized
	}
	if res := s.nonces.reserve(nonce, ts, now); res != authOK {
		return nil, res
	}
	return body, authOK
}

// Signed requires a valid, unreplayed operator signature before next runs.
// Every authentication failure answers the same 401 so callers learn nothing
// about which check failed. The verified body is handed to next unchanged.
func Signed(key []byte, maxNonces int, now func() time.Time) func(http.Handler) http.Handler {
	if len(key) == 0 || maxNonces < 1 {
		panic("middleware.Signed: key and nonce bound are required")
	}
	s := &signedRequests{key: bytes.Clone(key), nonces: &nonceCache{max: maxNonces, m: map[string]time.Time{}}, now: now}
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, res := s.authenticate(r)
			switch res {
			case authOK:
				r.Body = io.NopCloser(bytes.NewReader(body))
				r.ContentLength = int64(len(body))
				next.ServeHTTP(w, r)
			case authTooLarge:
				writeJSONError(w, http.StatusRequestEntityTooLarge, "request body too large")
			case authBusy:
				writeJSONError(w, http.StatusServiceUnavailable, "signature replay cache is full; retry later")
			default:
				writeJSONError(w, http.StatusUnauthorized, "unauthorized")
			}
		})
	}
}
