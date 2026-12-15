package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func okHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
}

func TestNormalizeMode(t *testing.T) {
	cases := map[string]string{
		"1": "A0", "2": "A11", "3": "A13",
		"A0": "A0", "A1b": "A1b", "A8b": "A8b", "A13": "A13",
	}
	for raw, want := range cases {
		got, ok := NormalizeMode(raw)
		if !ok || got != want {
			t.Errorf("NormalizeMode(%q) = %q, %v; want %q, true", raw, got, ok, want)
		}
	}
	for _, bad := range []string{"", "A9", "4", "a0", "A14", "mode1"} {
		if _, ok := NormalizeMode(bad); ok {
			t.Errorf("NormalizeMode(%q) unexpectedly valid", bad)
		}
	}
}

func TestIdentityRejectsInvalid(t *testing.T) {
	h := Chain(okHandler(), RequestID, Identity)
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("missing X-User-Id: got %d, want 401", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Errorf("401 Content-Type = %q, want application/json", ct)
	}
}

func TestModeAndTiming(t *testing.T) {
	h := Chain(okHandler(), RequestID, Mode("A0"), ServerTiming)
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("X-DB-Mode", "2")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d, want 200", rec.Code)
	}
	st := rec.Header().Get("Server-Timing")
	if !strings.Contains(st, "total;dur=") || !strings.Contains(st, "queue;dur=") {
		t.Errorf("Server-Timing = %q, missing queue/total", st)
	}
	if rec.Header().Get("X-Query-Time-Ms") == "" {
		t.Error("X-Query-Time-Ms header missing")
	}
}

func TestModeRejectsA9(t *testing.T) {
	h := Chain(okHandler(), RequestID, Mode("A0"))
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("X-DB-Mode", "A9")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Errorf("X-DB-Mode A9: got %d, want 400", rec.Code)
	}
}

func TestCORSOnlyFrontendOrigin(t *testing.T) {
	h := Chain(okHandler(), CORS("http://localhost:5173"))
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.Header.Set("Origin", "http://evil.example")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Errorf("foreign origin got %q, want no CORS header", got)
	}
	req2 := httptest.NewRequest(http.MethodGet, "/", nil)
	req2.Header.Set("Origin", "http://localhost:5173")
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)
	if got := rec2.Header().Get("Access-Control-Allow-Origin"); got != "http://localhost:5173" {
		t.Errorf("frontend origin got %q", got)
	}
}
