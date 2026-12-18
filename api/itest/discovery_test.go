package itest

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

type discoveryItem struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
type discoveryPage struct {
	Servers   []discoveryItem `json:"servers"`
	NextAfter *string         `json:"next_after"`
}

func TestDiscoveryIdentityAndMembershipPages(t *testing.T) {
	api := newTestAPI(t, newDB(t))
	page := func(t *testing.T, path, mode string, user int64) discoveryPage {
		t.Helper()
		rec := api.do(http.MethodGet, path, mode, user, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s: %d %s", mode, path, rec.Code, rec.Body)
		}
		var got discoveryPage
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		if got.Servers == nil {
			t.Fatal("empty memberships must be an array, not null")
		}
		return got
	}
	for _, mode := range []string{"A0", "A11", "A13"} {
		t.Run(mode, func(t *testing.T) {
			rec := api.do(http.MethodGet, "/me", mode, userID(0), "")
			var user discoveryItem
			if rec.Code != http.StatusOK {
				t.Fatalf("identity: %d %s", rec.Code, rec.Body)
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &user); err != nil {
				t.Fatal(err)
			}
			if user.ID != fmt.Sprint(userID(0)) || user.Name != "Player 0" {
				t.Fatalf("wrong selected identity: %+v", user)
			}
			first := page(t, "/me/servers?limit=1", mode, userID(0))
			if len(first.Servers) != 1 || first.Servers[0].ID != fmt.Sprint(server1) || first.NextAfter == nil || *first.NextAfter != fmt.Sprint(server1) {
				t.Fatalf("first page/order/cursor: %+v", first)
			}
			second := page(t, "/me/servers?limit=1&after="+*first.NextAfter, mode, userID(0))
			if len(second.Servers) != 1 || second.Servers[0].ID != fmt.Sprint(server2) || second.NextAfter != nil {
				t.Fatalf("exclusive second page: %+v", second)
			}
			last := page(t, "/me/servers?after="+second.Servers[0].ID, mode, userID(0))
			if len(last.Servers) != 0 || last.NextAfter != nil {
				t.Fatalf("end of memberships: %+v", last)
			}
			empty := page(t, "/me/servers", mode, nonMember)
			if len(empty.Servers) != 0 || empty.NextAfter != nil {
				t.Fatalf("invented membership: %+v", empty)
			}
		})
	}
	for _, path := range []string{"/me", "/me/servers"} {
		rec := api.do(http.MethodGet, path, "A0", userID(nUsers+100), "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unknown user %s: %d %s", path, rec.Code, rec.Body)
		}
		for _, raw := range []string{"", "0", "-1", "abc", "9223372036854775808"} {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.Header.Set("X-User-Id", raw)
			rec := httptest.NewRecorder()
			api.h.ServeHTTP(rec, req)
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("invalid identity %q %s: %d", raw, path, rec.Code)
			}
		}
	}
	for _, query := range []string{"after=0", "after=-1", "after=01", "after=9223372036854775808", "after=abc", "after=", "after=1&after=2", "limit=0", "limit=51", "limit=1.5", "limit=", "limit=1&limit=2", "after=%zz", "url=http://example.invalid"} {
		rec := api.do(http.MethodGet, "/me/servers?"+query, "A11", userID(0), "")
		if rec.Code != http.StatusBadRequest {
			t.Errorf("invalid paging %s: %d %s", query, rec.Code, rec.Body)
		}
	}
	if last := page(t, "/me/servers?after=9223372036854775807", "A0", userID(0)); len(last.Servers) != 0 || last.NextAfter != nil {
		t.Fatalf("max-int cursor should be a valid end page: %+v", last)
	}
}

func TestDiscoveryRequiresConfiguredDatabase(t *testing.T) {
	mux := http.NewServeMux()
	handler.NewMessaging(nil, nil, nil).RegisterRoutes(mux)
	h := middleware.Chain(mux, middleware.Identity, middleware.Mode("A0"), middleware.ServerTiming)
	for _, path := range []string{"/me", "/me/servers"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("X-User-Id", fmt.Sprint(userID(0)))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusServiceUnavailable {
			t.Errorf("unconfigured %s: %d %s", path, rec.Code, rec.Body)
		}
	}
}
