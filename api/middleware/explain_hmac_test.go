package middleware

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"
)

var signKey = []byte("explain-test-key")

func signedRequest(t *testing.T, ts time.Time, nonce, body string) *http.Request {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/explain", strings.NewReader(body))
	sec := strconv.FormatInt(ts.Unix(), 10)
	req.Header.Set("X-Timestamp", sec)
	req.Header.Set("X-Nonce", nonce)
	req.Header.Set("X-Signature", sign(signKey, sec, nonce, http.MethodPost, "/explain", []byte(body)))
	return req
}

// echo returns the body the handler received, proving the verified bytes reach it.
func echo() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		_, _ = w.Write(b)
	})
}

func nonce(i int) string { return strings.Repeat("0", 31) + strconv.FormatInt(int64(i), 16) }

func TestSignedAcceptsValidAndPassesBody(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h := Signed(signKey, 10, func() time.Time { return now })(echo())
	body := `{"query_name":"channel_page","params":[1],"mode_or_step":"A11"}`
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, signedRequest(t, now, nonce(1), body))
	if rec.Code != http.StatusOK || rec.Body.String() != body {
		t.Fatalf("got %d %q; want 200 with the signed body", rec.Code, rec.Body.String())
	}
}

func TestSignedRejections(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	cases := map[string]func() *http.Request{
		"no headers": func() *http.Request { return httptest.NewRequest(http.MethodPost, "/explain", strings.NewReader("{}")) },
		"tampered body": func() *http.Request {
			r := signedRequest(t, now, nonce(2), `{"a":1}`)
			r.Body = io.NopCloser(strings.NewReader(`{"a":2}`))
			return r
		},
		"wrong key": func() *http.Request {
			r := signedRequest(t, now, nonce(3), "{}")
			r.Header.Set("X-Signature", sign([]byte("other"), r.Header.Get("X-Timestamp"), nonce(3), http.MethodPost, "/explain", []byte("{}")))
			return r
		},
		"other path": func() *http.Request {
			r := signedRequest(t, now, nonce(4), "{}")
			r.URL.Path = "/explain2"
			return r
		},
		"too old":       func() *http.Request { return signedRequest(t, now.Add(-maxSkew-time.Second), nonce(5), "{}") },
		"too new":       func() *http.Request { return signedRequest(t, now.Add(maxSkew+time.Second), nonce(6), "{}") },
		"uppercase hex": func() *http.Request { return signedRequest(t, now, strings.Repeat("A", 32), "{}") },
	}
	for name, build := range cases {
		t.Run(name, func(t *testing.T) {
			h := Signed(signKey, 10, func() time.Time { return now })(echo())
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, build())
			if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"unauthorized"`) {
				t.Fatalf("got %d %q; want generic 401", rec.Code, rec.Body.String())
			}
		})
	}
}

func TestSignedSkewBoundaryIsInclusive(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h := Signed(signKey, 10, func() time.Time { return now })(echo())
	for i, ts := range []time.Time{now.Add(-maxSkew), now.Add(maxSkew)} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, signedRequest(t, ts, nonce(10+i), "{}"))
		if rec.Code != http.StatusOK {
			t.Fatalf("timestamp %v: got %d; want 200", ts.Sub(now), rec.Code)
		}
	}
}

func TestSignedRejectsReplayUntilExpiry(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	clock := now
	h := Signed(signKey, 10, func() time.Time { return clock })(echo())
	first := httptest.NewRecorder()
	h.ServeHTTP(first, signedRequest(t, now, nonce(1), "{}"))
	if first.Code != http.StatusOK {
		t.Fatalf("first request: %d", first.Code)
	}
	replay := httptest.NewRecorder()
	h.ServeHTTP(replay, signedRequest(t, now, nonce(1), "{}"))
	if replay.Code != http.StatusUnauthorized {
		t.Fatalf("replay: got %d; want 401", replay.Code)
	}
	// After retention, the original timestamp is outside the window, so the old
	// request still fails; a fresh timestamp with the same nonce is accepted.
	clock = now.Add(nonceRetention + time.Second)
	stale := httptest.NewRecorder()
	h.ServeHTTP(stale, signedRequest(t, now, nonce(1), "{}"))
	fresh := httptest.NewRecorder()
	h.ServeHTTP(fresh, signedRequest(t, clock, nonce(1), "{}"))
	if stale.Code != http.StatusUnauthorized || fresh.Code != http.StatusOK {
		t.Fatalf("after retention: stale %d, fresh %d; want 401, 200", stale.Code, fresh.Code)
	}
}

func TestSignedFullCacheReturns503WithoutEvicting(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h := Signed(signKey, 2, func() time.Time { return now })(echo())
	for i := 1; i <= 2; i++ {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, signedRequest(t, now, nonce(i), "{}"))
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d: %d", i, rec.Code)
		}
	}
	full := httptest.NewRecorder()
	h.ServeHTTP(full, signedRequest(t, now, nonce(3), "{}"))
	replay := httptest.NewRecorder()
	h.ServeHTTP(replay, signedRequest(t, now, nonce(1), "{}"))
	if full.Code != http.StatusServiceUnavailable || replay.Code != http.StatusUnauthorized {
		t.Fatalf("full cache %d, replay %d; want 503, 401", full.Code, replay.Code)
	}
}

func TestSignedRejectsOversizedBody(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	h := Signed(signKey, 10, func() time.Time { return now })(echo())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, signedRequest(t, now, nonce(1), strings.Repeat("x", maxBodyBytes+1)))
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("got %d; want 413", rec.Code)
	}
}
