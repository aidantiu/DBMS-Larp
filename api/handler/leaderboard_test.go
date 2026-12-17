package handler

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

func leaderboardServer(conns Conns) http.Handler {
	mux := http.NewServeMux()
	NewLeaderboard(conns, nil).RegisterRoutes(mux)
	return middleware.Chain(mux, middleware.Identity, middleware.Mode("A11"), middleware.ServerTiming)
}

const validMatch = `{"server_id":"1789000000000000001","teams":[` +
	`["1789000000000000011","1789000000000000012","1789000000000000013","1789000000000000014","1789000000000000015"],` +
	`["1789000000000000021","1789000000000000022","1789000000000000023","1789000000000000024","1789000000000000025"]],"winner":1}`

func TestLeaderboardValidation(t *testing.T) {
	h := leaderboardServer(nil)
	cases := []struct {
		name, method, path, body, key string
		want                          int
	}{
		{"bad server id", "GET", "/servers/abc/leaderboard", "", "", 400},
		{"limit too big", "GET", "/servers/1/leaderboard?limit=101", "", "", 400},
		{"limit zero", "GET", "/servers/1/leaderboard?limit=0", "", "", 400},
		{"int64 overflow", "GET", "/servers/9999999999999999999/leaderboard", "", "", 400},
		{"bad user id", "GET", "/servers/1/players/0/rank", "", "", 400},
		{"no database", "GET", "/servers/1/leaderboard", "", "", 503},
		{"no key", "POST", "/matches", validMatch, "", 400},
		{"bad json", "POST", "/matches", `{"server_id":`, "k1", 400},
		{"unknown field", "POST", "/matches", strings.Replace(validMatch, `"winner":1`, `"winner":1,"x":1`, 1), "k1", 400},
		{"winner 3", "POST", "/matches", strings.Replace(validMatch, `"winner":1`, `"winner":3`, 1), "k1", 400},
		{"valid match, no database", "POST", "/matches", validMatch, "k1", 503},
	}
	for _, c := range cases {
		req := httptest.NewRequest(c.method, c.path, strings.NewReader(c.body))
		req.Header.Set("X-User-Id", "1789000000000000011")
		if c.key != "" {
			req.Header.Set("Idempotency-Key", c.key)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != c.want {
			t.Errorf("%s: got %d (%s), want %d", c.name, rec.Code, rec.Body.String(), c.want)
		}
	}
}

func TestModeThreeIsNotSilentSQL(t *testing.T) {
	h := leaderboardServer(nil)
	req := httptest.NewRequest("GET", "/servers/1/leaderboard", nil)
	req.Header.Set("X-User-Id", "1789000000000000011")
	req.Header.Set("X-DB-Mode", "3")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "Redis") {
		t.Fatalf("Mode 3 without Redis: got %d, want 503", rec.Code)
	}
}
