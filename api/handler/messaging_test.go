package handler_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// newAPI mounts the messaging routes behind the same identity and mode middleware as main.go.
// Without a database every valid request is answered 503.
func newAPI() http.Handler {
	mux := http.NewServeMux()
	ids, err := snowflake.New(3)
	if err != nil {
		panic(err)
	}
	handler.NewMessaging(nil, nil, ids).RegisterRoutes(mux)
	return middleware.Chain(mux, middleware.Identity, middleware.Mode("A0"))
}

func do(t *testing.T, method, url, mode, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, url, strings.NewReader(body))
	req.Header.Set("X-User-Id", "1789000000000000042")
	if mode != "" {
		req.Header.Set("X-DB-Mode", mode)
	}
	rec := httptest.NewRecorder()
	newAPI().ServeHTTP(rec, req)
	return rec
}

func TestRejectsInvalidInput(t *testing.T) {
	cases := []struct{ name, method, url, mode, body string }{
		{"non-numeric channel", "GET", "/channels/abc/messages", "", ""},
		{"zero server id", "GET", "/servers/0/channels", "", ""},
		{"message limit above 50", "GET", "/channels/7/messages?limit=51", "", ""},
		{"message limit zero", "GET", "/channels/7/messages?limit=0", "", ""},
		{"page zero", "GET", "/channels/7/messages?page=0", "", ""},
		{"malformed before", "GET", "/channels/7/messages?before=x", "A3", ""},
		{"before in OFFSET mode", "GET", "/channels/7/messages?before=5", "A2", ""},
		{"page in keyset mode", "GET", "/channels/7/messages?page=2", "A3", ""},
		{"search limit above 25", "GET", "/servers/1/search?q=x&limit=26", "", ""},
		{"search without q", "GET", "/servers/1/search", "", ""},
		{"empty content", "POST", "/channels/7/messages", "", `{"content":""}`},
		{"whitespace-only content", "POST", "/channels/7/messages", "", `{"content":" \t\n"}`},
		{"NUL in content", "POST", "/channels/7/messages", "", `{"content":"a\u0000b"}`},
		{"unknown body field", "POST", "/channels/7/messages", "", `{"content":"gg","author_id":"1"}`},
		{"blank search", "GET", "/servers/1/search?q=%20", "", ""},
		{"bad json", "POST", "/channels/7/messages", "", `{`},
	}
	for _, c := range cases {
		if rec := do(t, c.method, c.url, c.mode, c.body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400 (%s)", c.name, rec.Code, rec.Body)
		}
	}
}

func TestNoDatabaseAnswers503(t *testing.T) {
	cases := []struct{ name, method, url, mode, body string }{
		{"channels", "GET", "/servers/7/channels", "", ""},
		{"latest page", "GET", "/channels/7/messages", "", ""},
		{"OFFSET page", "GET", "/channels/7/messages?page=3", "A1", ""},
		{"keyset history", "GET", "/channels/7/messages?before=9", "A3", ""},
		{"oldest", "GET", "/channels/7/messages/oldest", "", ""},
		{"search", "GET", "/servers/7/search?q=baron", "", ""},
		{"send", "POST", "/channels/7/messages", "", `{"content":"gg"}`},
		{"send in A10", "POST", "/channels/7/messages", "A10", `{"content":"gg"}`},
		{"Mode 3 ranks are not built", "GET", "/channels/7/messages", "3", ""},
	}
	for _, c := range cases {
		rec := do(t, c.method, c.url, c.mode, c.body)
		if rec.Code != http.StatusServiceUnavailable {
			t.Errorf("%s: got %d, want 503 (%s)", c.name, rec.Code, rec.Body)
		}
	}
}
