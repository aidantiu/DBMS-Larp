package handler_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// newAPI mounts the messaging routes behind the same identity and mode middleware as main.go.
// Uses nil DB for mock mode testing.
func newAPI() http.Handler {
	mux := http.NewServeMux()
	ids, err := snowflake.New(3)
	if err != nil {
		panic(err)
	}
	handler.NewMessaging(nil, ids).RegisterRoutes(mux) // nil DB uses mock data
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
		{"bad json", "POST", "/channels/7/messages", "", `{`},
	}
	for _, c := range cases {
		if rec := do(t, c.method, c.url, c.mode, c.body); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400 (%s)", c.name, rec.Code, rec.Body)
		}
	}
}

func TestPaginationFollowsMode(t *testing.T) {
	cases := []struct {
		mode, query    string
		wantPage       int
		wantBeforeNull bool
	}{
		{"1", "?page=3", 4, true}, // alias for A0: OFFSET
		{"A1b", "", 2, true},
		{"A3", "?before=1789234567890123460", 0, false}, // keyset
		{"3", "", 0, false},                             // alias for A13
	}
	for _, c := range cases {
		rec := do(t, "GET", "/channels/7/messages"+c.query, c.mode, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("mode %s: got %d (%s)", c.mode, rec.Code, rec.Body)
		}
		var page model.MessagesPage
		if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
			t.Fatal(err)
		}
		if (page.NextBefore == nil) != c.wantBeforeNull {
			t.Errorf("mode %s: next_before = %v", c.mode, page.NextBefore)
		}
		switch {
		case c.wantPage == 0 && page.NextPage != nil:
			t.Errorf("mode %s: next_page = %d, want null", c.mode, *page.NextPage)
		case c.wantPage != 0 && (page.NextPage == nil || *page.NextPage != c.wantPage):
			t.Errorf("mode %s: next_page = %v, want %d", c.mode, page.NextPage, c.wantPage)
		}
	}
}

func TestLimitsCapResults(t *testing.T) {
	var page model.MessagesPage
	rec := do(t, "GET", "/channels/7/messages?limit=2", "", "")
	if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Messages) != 2 {
		t.Errorf("messages limit=2 returned %d", len(page.Messages))
	}
	var res model.SearchResult
	rec = do(t, "GET", "/servers/1/search?q=baron&limit=1", "", "")
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatal(err)
	}
	if len(res.Messages) != 1 {
		t.Errorf("search limit=1 returned %d", len(res.Messages))
	}
}

func TestSendMessageUsesIdentity(t *testing.T) {
	rec := do(t, "POST", "/channels/7/messages", "", `{"content":"gg"}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("got %d (%s)", rec.Code, rec.Body)
	}
	var msg model.MessageResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &msg); err != nil {
		t.Fatal(err)
	}
	if msg.Author.ID != "1789000000000000042" || msg.ChannelID != "7" || msg.Content != "gg" {
		t.Errorf("unexpected message: %+v", msg)
	}

	// Without X-User-Id the identity middleware rejects before the handler runs.
	req := httptest.NewRequest("POST", "/channels/7/messages", strings.NewReader(`{"content":"gg"}`))
	anon := httptest.NewRecorder()
	newAPI().ServeHTTP(anon, req)
	if anon.Code != http.StatusUnauthorized {
		t.Errorf("anonymous send: got %d, want 401", anon.Code)
	}
}
