package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"
)

const testOrigin = "http://127.0.0.1:3000"

var tokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

func trustedRequest(method string) *http.Request {
	r := httptest.NewRequest(method, "/session", nil)
	r.Host = "127.0.0.1:3000"
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	return r
}

type bootstrapResult struct {
	status  int
	body    string
	cookies []*http.Cookie
	setRaw  []string
	session sessionResponse
}

func bootstrap(t *testing.T, store *sessionStore, cookies ...string) bootstrapResult {
	t.Helper()
	r := trustedRequest(http.MethodGet)
	for _, c := range cookies {
		r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: c})
	}
	w := httptest.NewRecorder()
	store.Bootstrap(w, r, nil)
	res := bootstrapResult{status: w.Code, body: w.Body.String(), cookies: w.Result().Cookies(), setRaw: w.Header().Values("Set-Cookie")}
	if w.Code == http.StatusOK {
		if err := json.Unmarshal(w.Body.Bytes(), &res.session); err != nil {
			t.Fatalf("decode session: %v", err)
		}
	}
	return res
}

func sessionCookieValue(t *testing.T, res bootstrapResult) string {
	t.Helper()
	if len(res.cookies) != 1 || res.cookies[0].Name != sessionCookieName {
		t.Fatalf("want one %s cookie, got %v", sessionCookieName, res.setRaw)
	}
	return res.cookies[0].Value
}

func authRequest(method, cookie string, csrf ...string) *http.Request {
	r := trustedRequest(method)
	r.URL.Path = "/api/me"
	if cookie != "" {
		r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: cookie})
	}
	for _, token := range csrf {
		r.Header.Add(csrfHeaderName, token)
	}
	return r
}

func authenticate(store *sessionStore, r *http.Request) (context.Context, int) {
	w := httptest.NewRecorder()
	ctx, ok := store.Authenticate(w, r)
	if ok {
		return ctx, http.StatusOK
	}
	if ctx != nil {
		panic("failed authentication returned a context")
	}
	return nil, w.Code
}

func waitDone(t *testing.T, ctx context.Context) {
	t.Helper()
	select {
	case <-ctx.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("session context was not cancelled")
	}
}

func TestTrustedBrowser(t *testing.T) {
	cases := []struct {
		name    string
		host    string
		headers [][2]string
		origin  string
		want    bool
	}{
		{name: "same-origin fetch without Origin", want: true},
		{name: "same-origin fetch with exact Origin", headers: [][2]string{{"Origin", testOrigin}}, want: true},
		{name: "fetch metadata mode and dest", headers: [][2]string{{"Sec-Fetch-Mode", "cors"}, {"Sec-Fetch-Dest", "empty"}}, want: true},
		{name: "missing Sec-Fetch-Site", headers: [][2]string{{"Sec-Fetch-Site", ""}}},
		{name: "cross-site", headers: [][2]string{{"Sec-Fetch-Site", "cross-site"}}},
		{name: "same-site", headers: [][2]string{{"Sec-Fetch-Site", "same-site"}}},
		{name: "user-initiated none", headers: [][2]string{{"Sec-Fetch-Site", "none"}}},
		{name: "duplicate Sec-Fetch-Site", headers: [][2]string{{"+Sec-Fetch-Site", "same-origin"}}},
		{name: "combined Sec-Fetch-Site", headers: [][2]string{{"Sec-Fetch-Site", "same-origin, cross-site"}}},
		{name: "uppercase Sec-Fetch-Site", headers: [][2]string{{"Sec-Fetch-Site", "Same-Origin"}}},
		{name: "rebinding Host", host: "evil.test:3000"},
		{name: "Host without port", host: "127.0.0.1"},
		{name: "localhost alias", host: "localhost:3000"},
		{name: "forwarded headers do not override Host", host: "evil.test:3000", headers: [][2]string{{"X-Forwarded-Host", "127.0.0.1:3000"}, {"Forwarded", "host=127.0.0.1:3000"}}},
		{name: "cross Origin", headers: [][2]string{{"Origin", "http://evil.test"}}},
		{name: "null Origin", headers: [][2]string{{"Origin", "null"}}},
		{name: "empty Origin", headers: [][2]string{{"Origin", ""}}},
		{name: "Origin with trailing slash", headers: [][2]string{{"Origin", testOrigin + "/"}}},
		{name: "Origin with other scheme", headers: [][2]string{{"Origin", "https://127.0.0.1:3000"}}},
		{name: "duplicate Origin", headers: [][2]string{{"Origin", testOrigin}, {"+Origin", testOrigin}}},
		{name: "navigation mode", headers: [][2]string{{"Sec-Fetch-Mode", "navigate"}}},
		{name: "no-cors subresource", headers: [][2]string{{"Sec-Fetch-Mode", "no-cors"}}},
		{name: "duplicate Sec-Fetch-Mode", headers: [][2]string{{"Sec-Fetch-Mode", "cors"}, {"+Sec-Fetch-Mode", "cors"}}},
		{name: "document destination", headers: [][2]string{{"Sec-Fetch-Dest", "document"}}},
		{name: "duplicate Sec-Fetch-Dest", headers: [][2]string{{"Sec-Fetch-Dest", "empty"}, {"+Sec-Fetch-Dest", "empty"}}},
		{name: "malformed configured origin", origin: "127.0.0.1:3000"},
		{name: "configured origin with path", origin: testOrigin + "/app"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := trustedRequest(http.MethodGet)
			if tc.host != "" {
				r.Host = tc.host
			}
			for _, h := range tc.headers {
				switch {
				case strings.HasPrefix(h[0], "+"):
					r.Header.Add(h[0][1:], h[1])
				case h[1] == "" && h[0] == "Sec-Fetch-Site":
					r.Header.Del(h[0])
				default:
					r.Header.Set(h[0], h[1])
				}
			}
			origin := testOrigin
			if tc.origin != "" {
				origin = tc.origin
			}
			if got := trustedBrowser(r, origin); got != tc.want {
				t.Fatalf("trustedBrowser = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestBootstrapIssuesOpaqueSessionAndSeparateCSRF(t *testing.T) {
	store := newSessionStore(0)
	defer store.Close()
	before := time.Now()
	res := bootstrap(t, store)
	if res.status != http.StatusOK {
		t.Fatalf("status = %d, want 200", res.status)
	}
	id := sessionCookieValue(t, res)
	c := res.cookies[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteStrictMode || c.Path != "/" || c.MaxAge != 0 || !c.Expires.IsZero() {
		t.Fatalf("cookie attributes = %+v", c)
	}
	if raw := strings.ToLower(res.setRaw[0]); strings.Contains(raw, "expires") || strings.Contains(raw, "max-age") {
		t.Fatalf("cookie must not persist: %q", res.setRaw[0])
	}
	if !tokenPattern.MatchString(id) || !tokenPattern.MatchString(res.session.CSRFToken) {
		t.Fatalf("tokens not 32-byte base64url: id=%q csrf=%q", id, res.session.CSRFToken)
	}
	if id == res.session.CSRFToken || strings.Contains(res.body, id) {
		t.Fatal("session ID must be distinct from the CSRF token and absent from the body")
	}
	if !strings.Contains(res.body, `"configured_api_modes":[]`) {
		t.Fatalf("nil modes must encode as []: %s", res.body)
	}
	if lo, hi := before.Add(defaultSessionTTL), time.Now().Add(defaultSessionTTL); res.session.ExpiresAt.Before(lo.Add(-time.Second)) || res.session.ExpiresAt.After(hi) {
		t.Fatalf("expires_at = %v, want about 8h from now", res.session.ExpiresAt)
	}

	w := httptest.NewRecorder()
	store.Bootstrap(w, trustedRequest(http.MethodGet), []string{"1", "A3"})
	if got := w.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body sessionResponse
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || len(body.ConfiguredAPIModes) != 2 || body.ConfiguredAPIModes[1] != "A3" {
		t.Fatalf("modes = %v (%v)", body.ConfiguredAPIModes, err)
	}
	if body.CSRFToken == res.session.CSRFToken {
		t.Fatal("independent sessions shared a CSRF token")
	}
}

func TestBootstrapReusesValidSessionWithoutExtendingExpiry(t *testing.T) {
	store := newSessionStore(0)
	defer store.Close()
	first := bootstrap(t, store)
	id := sessionCookieValue(t, first)
	time.Sleep(10 * time.Millisecond)
	again := bootstrap(t, store, id)
	if again.status != http.StatusOK || len(again.setRaw) != 0 {
		t.Fatalf("reuse status=%d set-cookie=%v", again.status, again.setRaw)
	}
	if again.session.CSRFToken != first.session.CSRFToken || !again.session.ExpiresAt.Equal(first.session.ExpiresAt) {
		t.Fatalf("reuse rotated or extended the session: %+v vs %+v", again.session, first.session)
	}

	unknown := bootstrap(t, store, strings.Repeat("A", 43))
	if unknown.status != http.StatusOK || sessionCookieValue(t, unknown) == id || unknown.session.CSRFToken == first.session.CSRFToken {
		t.Fatal("unknown cookie must receive a new session")
	}
	if dup := bootstrap(t, store, id, id); dup.status != http.StatusForbidden || len(dup.setRaw) != 0 {
		t.Fatalf("duplicate cookie bootstrap status=%d set-cookie=%v", dup.status, dup.setRaw)
	}
}

func TestAuthenticateRequiresSessionAndExactCSRF(t *testing.T) {
	store := newSessionStore(0)
	defer store.Close()
	a := bootstrap(t, store)
	b := bootstrap(t, store)
	idA, csrfA := sessionCookieValue(t, a), a.session.CSRFToken

	cases := []struct {
		name string
		r    *http.Request
		want int
	}{
		{"valid GET", authRequest(http.MethodGet, idA, csrfA), http.StatusOK},
		{"valid POST", authRequest(http.MethodPost, idA, csrfA), http.StatusOK},
		{"missing cookie", authRequest(http.MethodGet, "", csrfA), http.StatusUnauthorized},
		{"unknown cookie", authRequest(http.MethodGet, strings.Repeat("A", 43), csrfA), http.StatusUnauthorized},
		{"malformed cookie", authRequest(http.MethodGet, "short", csrfA), http.StatusUnauthorized},
		{"missing CSRF on GET", authRequest(http.MethodGet, idA), http.StatusForbidden},
		{"empty CSRF", authRequest(http.MethodGet, idA, ""), http.StatusForbidden},
		{"wrong CSRF", authRequest(http.MethodGet, idA, strings.Repeat("A", 43)), http.StatusForbidden},
		{"CSRF prefix", authRequest(http.MethodGet, idA, csrfA[:42]), http.StatusForbidden},
		{"other session's CSRF", authRequest(http.MethodGet, idA, b.session.CSRFToken), http.StatusForbidden},
		{"duplicate CSRF", authRequest(http.MethodGet, idA, csrfA, csrfA), http.StatusForbidden},
		{"session ID as CSRF", authRequest(http.MethodGet, idA, idA), http.StatusForbidden},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, status := authenticate(store, tc.r)
			if status != tc.want {
				t.Fatalf("status = %d, want %d", status, tc.want)
			}
			if status == http.StatusOK && ctx.Err() != nil {
				t.Fatal("authenticated context already cancelled")
			}
		})
	}

	dup := authRequest(http.MethodGet, idA, csrfA)
	dup.AddCookie(&http.Cookie{Name: sessionCookieName, Value: sessionCookieValue(t, b)})
	if _, status := authenticate(store, dup); status != http.StatusForbidden {
		t.Fatalf("duplicate session cookies status = %d, want 403", status)
	}

	w := httptest.NewRecorder()
	store.Authenticate(w, authRequest(http.MethodGet, "", csrfA))
	if w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String(), csrfA) {
		t.Fatalf("failure response leaked or was cacheable: %q", w.Body.String())
	}
}

func TestExpiryCancelsSessionAndStreams(t *testing.T) {
	store := newSessionStore(250 * time.Millisecond)
	defer store.Close()
	res := bootstrap(t, store)
	id := sessionCookieValue(t, res)
	ctx, status := authenticate(store, authRequest(http.MethodGet, id, res.session.CSRFToken))
	if status != http.StatusOK {
		t.Fatalf("status = %d", status)
	}
	stream, cancel := context.WithCancel(ctx) // a joined in-flight stream
	defer cancel()

	waitDone(t, ctx)
	waitDone(t, stream)
	if !errors.Is(context.Cause(ctx), errSessionExpired) {
		t.Fatalf("cause = %v, want expired", context.Cause(ctx))
	}
	if _, status := authenticate(store, authRequest(http.MethodGet, id, res.session.CSRFToken)); status != http.StatusUnauthorized {
		t.Fatalf("expired session status = %d, want 401", status)
	}
	if again := bootstrap(t, store, id); again.status != http.StatusOK || sessionCookieValue(t, again) == id || again.session.CSRFToken == res.session.CSRFToken {
		t.Fatal("expired session must be replaced, not reused")
	}
}

func TestLogoutRevokesSessionAndStreams(t *testing.T) {
	store := newSessionStore(0)
	defer store.Close()
	res := bootstrap(t, store)
	id, csrf := sessionCookieValue(t, res), res.session.CSRFToken
	ctx, _ := authenticate(store, authRequest(http.MethodGet, id, csrf))
	stream, cancel := context.WithCancel(ctx)
	defer cancel()

	w := httptest.NewRecorder()
	store.Logout(w, authRequest(http.MethodDelete, id))
	if w.Code != http.StatusForbidden || ctx.Err() != nil {
		t.Fatalf("logout without CSRF: status=%d ctxErr=%v", w.Code, ctx.Err())
	}

	w = httptest.NewRecorder()
	store.Logout(w, authRequest(http.MethodDelete, id, csrf))
	if w.Code != http.StatusNoContent {
		t.Fatalf("logout status = %d, want 204", w.Code)
	}
	cleared := w.Result().Cookies()
	if len(cleared) != 1 || cleared[0].Name != sessionCookieName || cleared[0].Value != "" || cleared[0].MaxAge >= 0 || cleared[0].Path != "/" {
		t.Fatalf("cookie not cleared: %v", w.Header().Values("Set-Cookie"))
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("logout response must be no-store")
	}
	waitDone(t, ctx)
	waitDone(t, stream)
	if !errors.Is(context.Cause(ctx), errSessionRevoked) {
		t.Fatalf("cause = %v, want revoked", context.Cause(ctx))
	}
	if _, status := authenticate(store, authRequest(http.MethodGet, id, csrf)); status != http.StatusUnauthorized {
		t.Fatalf("revoked session status = %d, want 401", status)
	}
	w = httptest.NewRecorder()
	store.Logout(w, authRequest(http.MethodDelete, id, csrf))
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("second logout status = %d, want 401", w.Code)
	}
	if again := bootstrap(t, store, id); sessionCookieValue(t, again) == id || again.session.CSRFToken == csrf {
		t.Fatal("revoked session must not be reused")
	}
}

func TestCloseRevokesAllSessionsLikeRestart(t *testing.T) {
	store := newSessionStore(0)
	var ctxs []context.Context
	var creds [][2]string
	for range 3 {
		res := bootstrap(t, store)
		id := sessionCookieValue(t, res)
		ctx, _ := authenticate(store, authRequest(http.MethodGet, id, res.session.CSRFToken))
		ctxs = append(ctxs, ctx)
		creds = append(creds, [2]string{id, res.session.CSRFToken})
	}
	store.Close()
	for i, ctx := range ctxs {
		waitDone(t, ctx)
		if _, status := authenticate(store, authRequest(http.MethodGet, creds[i][0], creds[i][1])); status != http.StatusUnauthorized {
			t.Fatalf("closed store status = %d, want 401", status)
		}
	}
	if res := bootstrap(t, store, creds[0][0]); res.status != http.StatusServiceUnavailable || len(res.setRaw) != 0 {
		t.Fatalf("bootstrap after Close: status=%d set-cookie=%v", res.status, res.setRaw)
	}

	restarted := newSessionStore(0)
	defer restarted.Close()
	if _, status := authenticate(restarted, authRequest(http.MethodGet, creds[0][0], creds[0][1])); status != http.StatusUnauthorized {
		t.Fatalf("restarted store accepted an old session: %d", status)
	}
}

func TestConcurrentReuseAndBoundedSessions(t *testing.T) {
	store := newSessionStore(0)
	defer store.Close()
	res := bootstrap(t, store)
	id, csrf := sessionCookieValue(t, res), res.session.CSRFToken

	const workers = 64
	var wg sync.WaitGroup
	errs := make(chan string, 2*workers)
	for range workers {
		wg.Add(2)
		go func() {
			defer wg.Done()
			r := trustedRequest(http.MethodGet)
			r.AddCookie(&http.Cookie{Name: sessionCookieName, Value: id})
			w := httptest.NewRecorder()
			store.Bootstrap(w, r, nil)
			var body sessionResponse
			if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body.CSRFToken != csrf || len(w.Header().Values("Set-Cookie")) != 0 {
				errs <- "concurrent bootstrap did not reuse the session"
			}
		}()
		go func() {
			defer wg.Done()
			if _, status := authenticate(store, authRequest(http.MethodGet, id, csrf)); status != http.StatusOK {
				errs <- "concurrent authenticate failed"
			}
		}()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Fatal(e)
	}

	bounded := newSessionStore(0)
	defer bounded.Close()
	_, existing := bounded.create()
	const created = 3 * maxOperatorSessions
	accepted := make(chan bool, created)
	for range created {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, sess := bounded.create()
			accepted <- sess != nil
		}()
	}
	wg.Wait()
	close(accepted)
	admitted := 1
	for ok := range accepted {
		if ok {
			admitted++
		}
	}
	bounded.mu.RLock()
	live := len(bounded.sessions)
	bounded.mu.RUnlock()
	if live != maxOperatorSessions || admitted != maxOperatorSessions || existing.ctx.Err() != nil {
		t.Fatalf("live=%d admitted=%d existingErr=%v; active operators must not be evicted", live, admitted, existing.ctx.Err())
	}
	if res := bootstrap(t, bounded); res.status != http.StatusServiceUnavailable || len(res.setRaw) != 0 {
		t.Fatalf("full bootstrap must fail without replacing credentials: %d %v", res.status, res.setRaw)
	}
}
