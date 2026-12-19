package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

const (
	proxyTestKey        = "gateway-proxy-test-key-not-a-real-secret"
	proxyTestExplainKey = "gateway-explain-test-key-not-a-real-secret"
	proxyTestRun        = "20261214T120000Z-a1b2c3"
	proxyTestTS         = 1797240000
)

var (
	proxyTestModes   = []string{"1", "2", "A0", "A3"}
	proxyNonceFormat = regexp.MustCompile(`^[0-9a-f]{32}$`)
	proxyZeroNonce   = strings.Repeat("0", 32)
)

// proxyHostileHeaders are browser-supplied headers that must never reach an upstream.
var proxyHostileHeaders = []string{
	"Cookie", "operator_session=abc",
	"Authorization", "Bearer browser",
	"X-Operator-CSRF", "csrf",
	"X-Forwarded-For", "10.0.0.1",
	"X-Forwarded-Host", "evil.example",
	"Forwarded", "for=1.2.3.4",
	"X-Real-Ip", "1.2.3.4",
	"Origin", "http://127.0.0.1:3000",
	"Referer", "http://127.0.0.1:3000/admin",
	"X-Timestamp", "1",
	"X-Nonce", proxyZeroNonce,
	"X-Signature", "sha256=" + strings.Repeat("0", 64),
	"X-Upstream", "http://evil.example",
	"Accept-Encoding", "gzip",
}

type proxyHit struct {
	method, path, query string
	header              http.Header
	body                []byte
}

type proxyTestServer struct {
	url  *url.URL
	mu   sync.Mutex
	hits []proxyHit
}

// newProxyTestServer records every request's raw bytes before respond runs;
// a nil respond answers 200 {"ok":true}.
func newProxyTestServer(t *testing.T, respond http.HandlerFunc) *proxyTestServer {
	t.Helper()
	s := &proxyTestServer{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Errorf("upstream read body: %v", err)
		}
		s.mu.Lock()
		s.hits = append(s.hits, proxyHit{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Clone(), body})
		s.mu.Unlock()
		if respond == nil {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"ok":true}`)
			return
		}
		respond(w, r)
	}))
	t.Cleanup(srv.Close)
	s.url, _ = url.Parse(srv.URL)
	return s
}

func (s *proxyTestServer) snapshot() []proxyHit {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.hits)
}

func (s *proxyTestServer) count(method string) int {
	n := 0
	for _, h := range s.snapshot() {
		if h.method == method {
			n++
		}
	}
	return n
}

func newTestProxy(t *testing.T, api, runner *url.URL, timeout time.Duration) *proxy {
	t.Helper()
	p := newProxy(api, runner, []byte(proxyTestKey), []byte(proxyTestExplainKey), proxyTestModes, timeout).(*proxy)
	p.now = func() time.Time { return time.Unix(proxyTestTS, 0) }
	t.Cleanup(func() {
		p.apiRT.(*http.Transport).CloseIdleConnections()
		p.runnerRT.(*http.Transport).CloseIdleConnections()
	})
	return p
}

func proxyRequest(method, target string, body []byte, header ...string) *http.Request {
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	r := httptest.NewRequest(method, target, rd)
	for i := 0; i+1 < len(header); i += 2 {
		r.Header.Add(header[i], header[i+1])
	}
	return r
}

func serveProxy(h http.Handler, r *http.Request) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

// onlyProxyHeaders fails when an upstream saw a header outside allowed plus
// the transport's own framing headers.
func onlyProxyHeaders(t *testing.T, got http.Header, allowed ...string) {
	t.Helper()
	for name, values := range got {
		if !slices.Contains(allowed, name) && name != "User-Agent" && name != "Content-Length" && name != "Connection" {
			t.Errorf("upstream received header %s: %q", name, values)
		}
	}
}

func checkProxySignature(t *testing.T, hit proxyHit, key, method, path string) string {
	t.Helper()
	for _, name := range []string{"X-Timestamp", "X-Nonce", "X-Signature"} {
		if vs := hit.header.Values(name); len(vs) != 1 {
			t.Fatalf("%s values = %q, want one gateway value", name, vs)
		}
	}
	ts, nonce := hit.header.Get("X-Timestamp"), hit.header.Get("X-Nonce")
	if ts != strconv.Itoa(proxyTestTS) || !proxyNonceFormat.MatchString(nonce) || nonce == proxyZeroNonce {
		t.Fatalf("timestamp %q nonce %q are not fresh gateway values", ts, nonce)
	}
	if hit.method != method || hit.path != path {
		t.Fatalf("upstream saw %s %s, want %s %s", hit.method, hit.path, method, path)
	}
	m := hmac.New(sha256.New, []byte(key))
	m.Write([]byte(ts + "\n" + nonce + "\n" + method + "\n" + path + "\n"))
	m.Write(hit.body)
	want := "sha256=" + hex.EncodeToString(m.Sum(nil))
	if !hmac.Equal([]byte(hit.header.Get("X-Signature")), []byte(want)) {
		t.Fatalf("signature does not cover the forwarded bytes")
	}
	return nonce
}

func checkProxyFailure(t *testing.T, w *httptest.ResponseRecorder, want int, leaks ...string) {
	t.Helper()
	var body map[string]string
	if w.Code != want || json.Unmarshal(w.Body.Bytes(), &body) != nil || body["error"] == "" {
		t.Fatalf("got %d %q, want %d with an {error} body", w.Code, w.Body.String(), want)
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("failure Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	for _, leak := range leaks {
		if strings.Contains(w.Body.String(), leak) {
			t.Errorf("failure body %q leaks %q", w.Body.String(), leak)
		}
	}
}

func TestProxyForwardsAPIWriteVerbatim(t *testing.T) {
	api := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Type", "application/json")
		h.Set("Server-Timing", "db;dur=12.3, total;dur=14.8")
		h.Set("X-Query-Time-Ms", "12.3")
		h.Set("Set-Cookie", "upstream=1")
		h.Set("Location", "http://host-a:8080/elsewhere")
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("X-Signature", "sha256=upstream")
		w.WriteHeader(http.StatusConflict)
		_, _ = io.WriteString(w, "{\"error\":\"key reused\"}\n")
	})
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	body := []byte("{\"server_id\":\"1\",  \"teams\":[[\"2\"],[\"3\"]],\"winner\":1}\n")
	header := append([]string{
		"X-User-Id", "9223372036854775807",
		"X-DB-Mode", "A3",
		"Idempotency-Key", "match-42",
		"Content-Type", "application/json",
	}, proxyHostileHeaders...)

	w := serveProxy(p, proxyRequest(http.MethodPost, "/api/matches", body, header...))

	if w.Code != http.StatusConflict || w.Body.String() != "{\"error\":\"key reused\"}\n" {
		t.Fatalf("got %d %q, want the upstream 409 unchanged", w.Code, w.Body.String())
	}
	if w.Header().Get("Server-Timing") != "db;dur=12.3, total;dur=14.8" || w.Header().Get("X-Query-Time-Ms") != "12.3" {
		t.Errorf("timing headers not preserved: %v", w.Header())
	}
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("Cache-Control = %q", w.Header().Get("Cache-Control"))
	}
	for _, name := range []string{"Set-Cookie", "Location", "Access-Control-Allow-Origin", "X-Signature"} {
		if v := w.Header().Get(name); v != "" {
			t.Errorf("response leaked %s: %q", name, v)
		}
	}
	hits := api.snapshot()
	if len(hits) != 1 || hits[0].method != http.MethodPost || hits[0].path != "/matches" || hits[0].query != "" {
		t.Fatalf("upstream hits = %+v, want one POST /matches", hits)
	}
	if !bytes.Equal(hits[0].body, body) {
		t.Errorf("upstream body = %q, want the raw browser bytes", hits[0].body)
	}
	onlyProxyHeaders(t, hits[0].header, "X-User-Id", "X-Db-Mode", "Idempotency-Key", "Content-Type")
	if h := hits[0].header; h.Get("X-User-Id") != "9223372036854775807" || h.Get("X-Db-Mode") != "A3" || h.Get("Idempotency-Key") != "match-42" || h.Get("Content-Type") != "application/json" {
		t.Errorf("forwarded headers = %v", h)
	}
	if len(runner.snapshot()) != 0 {
		t.Error("API request reached the runner")
	}
}

type proxyAcceptCase struct {
	target, path, query string
}

func TestProxyAcceptsDeclaredRoutesAndForwardsQueryVerbatim(t *testing.T) {
	api := newProxyTestServer(t, nil)
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	cases := []proxyAcceptCase{
		{"/api/me", "/me", ""},
		{"/api/me/servers?after=9223372036854775807&limit=50", "/me/servers", "after=9223372036854775807&limit=50"},
		{"/api/servers/1/channels", "/servers/1/channels", ""},
		{"/api/servers/1/search?q=gg%20wp+%26&limit=25", "/servers/1/search", "q=gg%20wp+%26&limit=25"},
		{"/api/servers/1/leaderboard?limit=100", "/servers/1/leaderboard", "limit=100"},
		{"/api/servers/1/players/9223372036854775807/rank", "/servers/1/players/9223372036854775807/rank", ""},
		{"/api/channels/1/messages?before=5&limit=1", "/channels/1/messages", "before=5&limit=1"},
		{"/api/channels/1/messages?page=3", "/channels/1/messages", "page=3"},
		{"/api/channels/1/messages/oldest", "/channels/1/messages/oldest", ""},
	}
	for i, c := range cases {
		metadata := strings.HasPrefix(c.target, "/api/me")
		mode := "2"
		if metadata {
			mode = "A9" // metadata reads are mode-independent: stripped, not validated
		}
		w := serveProxy(p, proxyRequest(http.MethodGet, c.target, nil, "X-User-Id", "42", "X-DB-Mode", mode))
		if w.Code != http.StatusOK || w.Body.String() != `{"ok":true}` {
			t.Fatalf("%s: got %d %q", c.target, w.Code, w.Body.String())
		}
		hits := api.snapshot()
		if len(hits) != i+1 {
			t.Fatalf("%s: %d upstream hits, want %d", c.target, len(hits), i+1)
		}
		hit := hits[i]
		if hit.path != c.path || hit.query != c.query {
			t.Errorf("%s: upstream saw %s?%s, want %s?%s", c.target, hit.path, hit.query, c.path, c.query)
		}
		if got := hit.header.Values("X-Db-Mode"); metadata && len(got) != 0 || !metadata && !slices.Equal(got, []string{"2"}) {
			t.Errorf("%s: upstream X-DB-Mode = %q", c.target, got)
		}
		onlyProxyHeaders(t, hit.header, "X-User-Id", "X-Db-Mode")
	}
}

type proxyRejectCase struct {
	method, target string
	header         []string
	body           []byte
	want           int
}

func TestProxyRejectsRoutesQueriesHeadersAndModes(t *testing.T) {
	api := newProxyTestServer(t, nil)
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	user := []string{"X-User-Id", "42"}
	withMode := func(modes ...string) []string {
		h := []string{"X-User-Id", "42"}
		for _, m := range modes {
			h = append(h, "X-DB-Mode", m)
		}
		return h
	}
	get, post := http.MethodGet, http.MethodPost
	cases := []proxyRejectCase{
		{get, "/api/admin", user, nil, http.StatusNotFound},
		{get, "/api/me/", user, nil, http.StatusNotFound},
		{get, "/api//me", user, nil, http.StatusNotFound},
		{get, "/runner/runs/" + proxyTestRun + "/cancel", nil, nil, http.StatusMethodNotAllowed},
		{post, "/runner/runs/" + proxyTestRun + "/cancel", nil, []byte("{}"), http.StatusBadRequest},
		{get, "/api/monitoring/query", user, nil, http.StatusNotFound},
		{post, "/api/me", user, []byte("{}"), http.StatusMethodNotAllowed},
		{http.MethodHead, "/api/me", user, nil, http.StatusMethodNotAllowed},
		{http.MethodDelete, "/runner/runs/" + proxyTestRun, nil, nil, http.StatusMethodNotAllowed},
		{get, "/runner/runs", nil, nil, http.StatusMethodNotAllowed},
		{get, "/api/servers/1%2F2/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/%31/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/01/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/0/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/-1/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/9223372036854775808/channels", withMode("1"), nil, http.StatusBadRequest},
		{get, "/runner/runs/not-a-run", nil, nil, http.StatusBadRequest},
		{get, "/runner/runs/" + proxyTestRun + "?x=1", nil, nil, http.StatusBadRequest},
		{get, "/api/me?x=1", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?limit=1&limit=2", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?limit=51", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?limit=050", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?limit", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?limit=5;after=1", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?lim%69t=5", user, nil, http.StatusBadRequest},
		{get, "/api/me/servers?after=1&&limit=5", user, nil, http.StatusBadRequest},
		{get, "/api/servers/1/search?limit=5", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/search?q=%20+", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/search?q=a&limit=26", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/leaderboard?limit=101", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/channels/1/messages?page=0", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/channels/1/messages?cursor=5", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/channels/1/messages/oldest?limit=5", withMode("1"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode(), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode("A9"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode("3"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode("A13"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode("a0"), nil, http.StatusBadRequest},
		{get, "/api/servers/1/channels", withMode("1", "2"), nil, http.StatusBadRequest},
		{get, "/api/me", nil, nil, http.StatusBadRequest},
		{get, "/api/me", []string{"X-User-Id", "abc"}, nil, http.StatusBadRequest},
		{get, "/api/me", []string{"X-User-Id", "1", "X-User-Id", "2"}, nil, http.StatusBadRequest},
		{get, "/api/me", user, []byte("x"), http.StatusBadRequest},
		{post, "/api/matches", withMode("1"), []byte("{}"), http.StatusBadRequest},
		{post, "/api/matches", append(withMode("1"), "Idempotency-Key", strings.Repeat("k", 256)), []byte("{}"), http.StatusBadRequest},
		{post, "/api/matches", append(withMode("1"), "Idempotency-Key", "a", "Idempotency-Key", "b"), []byte("{}"), http.StatusBadRequest},
		{post, "/api/matches?retry=1", append(withMode("1"), "Idempotency-Key", "a"), []byte("{}"), http.StatusBadRequest},
	}
	for _, c := range cases {
		w := serveProxy(p, proxyRequest(c.method, c.target, c.body, c.header...))
		checkProxyFailure(t, w, c.want)
		if c.want == http.StatusMethodNotAllowed && w.Header().Get("Allow") == "" {
			t.Errorf("%s %s: 405 without Allow", c.method, c.target)
		}
	}
	if n := len(api.snapshot()) + len(runner.snapshot()); n != 0 {
		t.Fatalf("%d rejected requests reached an upstream", n)
	}
}

func TestProxyBodyLimitIsExactAndNeverForwardsAPrefix(t *testing.T) {
	api := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusCreated) })
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	header := []string{"X-User-Id", "42", "X-DB-Mode", "1", "Content-Type", "application/json"}
	const target = "/api/channels/7/messages"

	exact := bytes.Repeat([]byte("a"), proxyMaxBody)
	if w := serveProxy(p, proxyRequest(http.MethodPost, target, exact, header...)); w.Code != http.StatusCreated {
		t.Fatalf("exactly 1 MiB: got %d %q", w.Code, w.Body.String())
	}
	hits := api.snapshot()
	if len(hits) != 1 || !bytes.Equal(hits[0].body, exact) {
		t.Fatalf("exactly 1 MiB was not forwarded byte-for-byte")
	}

	over := bytes.Repeat([]byte("a"), proxyMaxBody+1)
	checkProxyFailure(t, serveProxy(p, proxyRequest(http.MethodPost, target, over, header...)), http.StatusRequestEntityTooLarge)
	chunked := proxyRequest(http.MethodPost, target, over, header...)
	chunked.ContentLength = -1 // unknown length: only the bounded read can catch it
	checkProxyFailure(t, serveProxy(p, chunked), http.StatusRequestEntityTooLarge)
	if n := len(api.snapshot()); n != 1 {
		t.Fatalf("oversized bodies reached the API: %d hits", n)
	}
}

type proxyExplainCase struct {
	mode, body string
	ok         bool
}

func TestProxyExplainModeMustBeEnabledAndMatchHeader(t *testing.T) {
	api := newProxyTestServer(t, nil)
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	cases := []proxyExplainCase{
		{"1", `{"query_name":"latest_messages","params":["1",50],"mode_or_step":"A0"}`, true},
		{"A0", `{"query_name":"latest_messages","params":[],"mode_or_step":"1"}`, true},
		{"A3", "{\"mode_or_step\":\"A3\",\n\"params\":[1],\"query_name\":\"q\"}", true},
		{"1", `{"query_name":"q","params":[],"mode_or_step":"A3"}`, false},
		{"2", `{"query_name":"q","params":[],"mode_or_step":"A11"}`, false},
		{"A3", `{"query_name":"q","params":[],"mode_or_step":"A9"}`, false},
		{"1", `{"query_name":"q","params":[],"mode_or_step":"1","sql":"select 1"}`, false},
		{"1", `{"query_name":"q","query_name":"r","params":[],"mode_or_step":"1"}`, false},
		{"1", `{"Query_name":"q","params":[],"mode_or_step":"1"}`, false},
		{"1", `{"query_name":"q","params":{},"mode_or_step":"1"}`, false},
		{"1", `{"query_name":"","params":[],"mode_or_step":"1"}`, false},
		{"1", `{"query_name":"q","params":[],"mode_or_step":null}`, false},
		{"1", `{"query_name":"q","params":[],"mode_or_step":"1"} {}`, false},
		{"1", `{"query_name":"q","params":[]}`, false},
		{"1", `[]`, false},
	}
	for _, c := range cases {
		before := len(api.snapshot())
		w := serveProxy(p, proxyRequest(http.MethodPost, "/api/explain", []byte(c.body), "X-User-Id", "42", "X-DB-Mode", c.mode, "Content-Type", "application/json"))
		hits := api.snapshot()
		if !c.ok {
			checkProxyFailure(t, w, http.StatusBadRequest)
			if len(hits) != before {
				t.Errorf("rejected explain %s reached the API", c.body)
			}
			continue
		}
		if w.Code != http.StatusOK || len(hits) != before+1 || hits[before].path != "/explain" || !bytes.Equal(hits[before].body, []byte(c.body)) {
			t.Errorf("explain %s with mode %s was not forwarded verbatim (status %d)", c.body, c.mode, w.Code)
			continue
		}
		// The API verifies POST /explain with its own key, never the runner's.
		checkProxySignature(t, hits[before], proxyTestExplainKey, http.MethodPost, "/explain")
	}
}

func TestProxyRunRequestsAreValidatedAndSignedOverOriginalBytes(t *testing.T) {
	runner := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusCreated)
		_, _ = io.WriteString(w, `{"id":"`+proxyTestRun+`"}`)
	})
	api := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	header := append([]string{"X-User-Id", "42", "X-DB-Mode", "1", "Content-Type", "text/plain"}, proxyHostileHeaders...)

	valid := []string{
		"{ \"preset\":\"mixed-traffic\",\"mode_or_step\":\"mode1\",\n \"rate_ladder\":[100, 1500],\"duration\":\"5m\" }",
		`{"duration":"60s","rate_ladder":[1],"mode_or_step":"A3","preset":"chat-flood"}`,
	}
	for i, body := range valid {
		w := serveProxy(p, proxyRequest(http.MethodPost, "/runner/runs", []byte(body), header...))
		if w.Code != http.StatusCreated || w.Body.String() != `{"id":"`+proxyTestRun+`"}` {
			t.Fatalf("valid run %d: got %d %q", i, w.Code, w.Body.String())
		}
		hits := runner.snapshot()
		if len(hits) != i+1 || !bytes.Equal(hits[i].body, []byte(body)) {
			t.Fatalf("valid run %d was not forwarded byte-for-byte", i)
		}
		checkProxySignature(t, hits[i], proxyTestKey, http.MethodPost, "/runs")
		onlyProxyHeaders(t, hits[i].header, "X-Timestamp", "X-Nonce", "X-Signature", "Content-Type")
		if hits[i].header.Get("Content-Type") != "application/json" {
			t.Errorf("runner Content-Type = %q", hits[i].header.Get("Content-Type"))
		}
	}

	invalid := []string{
		`{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"chat-rush","mode_or_step":"mode2","rate_ladder":[100],"duration":"30s"}`, // demo-only show run
		`{"preset":"../mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode3","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"A9","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"A11","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"1","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[0],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[1501],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[1.5],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":["100"],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":100,"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"0s"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"-1m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m","script":"/tmp/x.js"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m","command":["sh"]}`,
		`{"preset":"mixed-traffic","preset":"chat-flood","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}`,
		`{"Preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100]}`,
		`{"preset":"mixed-traffic","mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}{}`,
		`{"preset":null,"mode_or_step":"mode1","rate_ladder":[100],"duration":"5m"}`,
		`["mixed-traffic"]`,
		``,
	}
	for _, body := range invalid {
		checkProxyFailure(t, serveProxy(p, proxyRequest(http.MethodPost, "/runner/runs", []byte(body), header...)), http.StatusBadRequest, proxyTestKey)
	}
	if n := len(runner.snapshot()); n != len(valid) {
		t.Fatalf("invalid run requests reached the runner: %d hits", n)
	}
	if len(api.snapshot()) != 0 {
		t.Error("runner request reached the API")
	}
}

func TestProxySignsEachRunnerReadWithFreshNonceWithoutLeakingSecrets(t *testing.T) {
	runner := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Type", "application/json")
		h.Set("X-Signature", r.Header.Get("X-Signature"))
		h.Set("X-Nonce", r.Header.Get("X-Nonce"))
		h.Set("X-Timestamp", r.Header.Get("X-Timestamp"))
		h.Set("Set-Cookie", "runner=1")
		_, _ = io.WriteString(w, `{"id":"`+proxyTestRun+`","status":"running"}`)
	})
	api := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	header := append([]string{"X-User-Id", "42", "X-DB-Mode", "1"}, proxyHostileHeaders...)

	// p.now is fixed, so both requests share one timestamp second.
	for range 2 {
		w := serveProxy(p, proxyRequest(http.MethodGet, "/runner/runs/"+proxyTestRun, nil, header...))
		if w.Code != http.StatusOK || w.Body.String() != `{"id":"`+proxyTestRun+`","status":"running"}` {
			t.Fatalf("got %d %q", w.Code, w.Body.String())
		}
		for name, values := range w.Header() {
			switch name {
			case "Content-Type", "Cache-Control":
			default:
				t.Errorf("response exposed header %s: %q", name, values)
			}
			for _, v := range values {
				if strings.Contains(v, proxyTestKey) {
					t.Errorf("response header %s exposes the runner key", name)
				}
			}
		}
		if strings.Contains(w.Body.String(), proxyTestKey) {
			t.Error("response body exposes the runner key")
		}
	}
	hits := runner.snapshot()
	if len(hits) != 2 {
		t.Fatalf("runner hits = %d, want 2", len(hits))
	}
	first := checkProxySignature(t, hits[0], proxyTestKey, http.MethodGet, "/runs/"+proxyTestRun)
	second := checkProxySignature(t, hits[1], proxyTestKey, http.MethodGet, "/runs/"+proxyTestRun)
	if first == second {
		t.Fatalf("same-second reads reused nonce %s", first)
	}
	for _, hit := range hits {
		if len(hit.body) != 0 || hit.query != "" {
			t.Errorf("runner GET carried body %q query %q", hit.body, hit.query)
		}
		onlyProxyHeaders(t, hit.header, "X-Timestamp", "X-Nonce", "X-Signature")
	}
}

func TestProxySignsRunnerCancelWithEmptyBody(t *testing.T) {
	runner := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = io.WriteString(w, `{"id":"`+proxyTestRun+`","status":"running"}`)
	})
	api := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)
	w := serveProxy(p, proxyRequest(http.MethodPost, "/runner/runs/"+proxyTestRun+"/cancel", nil))
	if w.Code != http.StatusAccepted {
		t.Fatalf("got %d %q", w.Code, w.Body.String())
	}
	hits := runner.snapshot()
	if len(hits) != 1 {
		t.Fatalf("runner hits = %d, want 1", len(hits))
	}
	checkProxySignature(t, hits[0], proxyTestKey, http.MethodPost, "/runs/"+proxyTestRun+"/cancel")
	if len(hits[0].body) != 0 || hits[0].query != "" {
		t.Errorf("runner cancel carried body %q query %q", hits[0].body, hits[0].query)
	}
}

func TestProxyNeverReplaysAmbiguousWrites(t *testing.T) {
	// Reads succeed; writes are received in full and then the connection is
	// dropped without a response, the ambiguous case a transport might replay.
	drop := func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"id":"42","name":"demo"}`)
			return
		}
		conn, _, err := http.NewResponseController(w).Hijack()
		if err != nil {
			t.Errorf("hijack: %v", err)
			return
		}
		_ = conn.Close()
	}
	api := newProxyTestServer(t, drop)
	runner := newProxyTestServer(t, drop)
	p := newTestProxy(t, api.url, runner.url, 5*time.Second)

	for _, body := range [][]byte{nil, []byte(`{"winner":1}`)} {
		// An idle connection plus Idempotency-Key must not make even an empty
		// ambiguous POST replayable. The API still owns payload validation.
		if w := serveProxy(p, proxyRequest(http.MethodGet, "/api/me", nil, "X-User-Id", "42")); w.Code != http.StatusOK {
			t.Fatalf("warm-up read: %d", w.Code)
		}
		match := proxyRequest(http.MethodPost, "/api/matches", body, "X-User-Id", "42", "X-DB-Mode", "1", "Idempotency-Key", "match-1")
		checkProxyFailure(t, serveProxy(p, match), http.StatusBadGateway, api.url.Host)
	}
	message := proxyRequest(http.MethodPost, "/api/channels/1/messages", []byte(`{"content":"gg"}`), "X-User-Id", "42", "X-DB-Mode", "1")
	checkProxyFailure(t, serveProxy(p, message), http.StatusBadGateway, api.url.Host)
	run := proxyRequest(http.MethodPost, "/runner/runs", []byte(`{"preset":"match-burst","mode_or_step":"mode2","rate_ladder":[10],"duration":"1s"}`))
	checkProxyFailure(t, serveProxy(p, run), http.StatusBadGateway, runner.url.Host)

	if n := api.count(http.MethodPost); n != 3 {
		t.Errorf("API received %d writes, want exactly 3 (no replay)", n)
	}
	if n := runner.count(http.MethodPost); n != 1 {
		t.Errorf("runner received %d run starts, want exactly 1 (no replay)", n)
	}
}

func TestProxyUpstreamFailureOutcomes(t *testing.T) {
	release := make(chan struct{})
	slow := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-release:
		}
	})
	t.Cleanup(func() { close(release) })
	p := newTestProxy(t, slow.url, slow.url, 100*time.Millisecond)
	checkProxyFailure(t, serveProxy(p, proxyRequest(http.MethodGet, "/api/me", nil, "X-User-Id", "42")), http.StatusGatewayTimeout, slow.url.Host)
	write := proxyRequest(http.MethodPost, "/api/channels/1/messages", []byte(`{"content":"gg"}`), "X-User-Id", "42", "X-DB-Mode", "1")
	checkProxyFailure(t, serveProxy(p, write), http.StatusGatewayTimeout, slow.url.Host)
	// Streams have no overall deadline, but waiting for response headers is bounded.
	checkProxyFailure(t, serveProxy(p, proxyRequest(http.MethodGet, "/runner/runs/"+proxyTestRun+"/stream", nil)), http.StatusGatewayTimeout, slow.url.Host)
	if n := slow.count(http.MethodPost); n != 1 {
		t.Errorf("timed-out write was sent %d times", n)
	}

	gone := httptest.NewServer(http.NotFoundHandler())
	goneURL, _ := url.Parse(gone.URL)
	gone.Close()
	q := newTestProxy(t, goneURL, goneURL, time.Second)
	checkProxyFailure(t, serveProxy(q, proxyRequest(http.MethodGet, "/api/me", nil, "X-User-Id", "42")), http.StatusBadGateway, goneURL.Host)
	checkProxyFailure(t, serveProxy(q, proxyRequest(http.MethodGet, "/runner/runs/"+proxyTestRun, nil)), http.StatusBadGateway, goneURL.Host)

	// The demo user ID doubles as the status the upstream answers with.
	status := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		code, _ := strconv.Atoi(r.Header.Get("X-User-Id"))
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Retry-After", "1")
		w.WriteHeader(code)
		_, _ = io.WriteString(w, `{"error":"upstream `+strconv.Itoa(code)+`"}`)
	})
	s := newTestProxy(t, status.url, status.url, time.Second)
	for _, code := range []int{http.StatusUnauthorized, http.StatusNotFound, http.StatusConflict, http.StatusServiceUnavailable} {
		w := serveProxy(s, proxyRequest(http.MethodGet, "/api/me", nil, "X-User-Id", strconv.Itoa(code)))
		if w.Code != code || w.Body.String() != `{"error":"upstream `+strconv.Itoa(code)+`"}` || w.Header().Get("Retry-After") != "1" {
			t.Errorf("upstream %d became %d %q", code, w.Code, w.Body.String())
		}
	}

	ended, cancel := context.WithCancel(context.Background())
	cancel()
	checkProxyFailure(t, serveProxy(s, proxyRequest(http.MethodGet, "/api/me", nil, "X-User-Id", "42").WithContext(ended)), http.StatusUnauthorized)
}

func waitProxySignal(t *testing.T, ch <-chan struct{}, what string) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
	}
}

func readProxyFrame(t *testing.T, br *bufio.Reader) string {
	t.Helper()
	got := make(chan string, 1)
	go func() {
		var frame strings.Builder
		for {
			line, err := br.ReadString('\n')
			if err != nil || line == "\n" {
				got <- frame.String()
				return
			}
			frame.WriteString(line)
		}
	}()
	select {
	case frame := <-got:
		return frame
	case <-time.After(5 * time.Second):
		t.Fatal("SSE frame was not flushed while the upstream stream stayed open")
		return ""
	}
}

func TestProxyStreamsRunnerFramesEarlyAndClosesUpstreamOnCancel(t *testing.T) {
	const frame = "data: {\"t\":1797240000,\"rps\":1000,\"p95_ms\":42.5,\"error_rate\":0}\n"
	closed := make(chan struct{}, 2)
	runner := newProxyTestServer(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, frame+"\n")
		_ = http.NewResponseController(w).Flush()
		<-r.Context().Done()
		closed <- struct{}{}
	})
	api := newProxyTestServer(t, nil)
	p := newTestProxy(t, api.url, runner.url, 100*time.Millisecond)
	revoke := make(chan struct{})
	// Mirrors the gateway: the request context ends with the client or the
	// operator session, whichever comes first.
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		go func() {
			select {
			case <-revoke:
				cancel()
			case <-ctx.Done():
			}
		}()
		p.ServeHTTP(w, r.WithContext(ctx))
	}))
	t.Cleanup(gw.Close)
	open := func(ctx context.Context) (*http.Response, *bufio.Reader) {
		t.Helper()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, gw.URL+"/runner/runs/"+proxyTestRun+"/stream", nil)
		if err != nil {
			t.Fatal(err)
		}
		resp, err := gw.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != "text/event-stream" || resp.Header.Get("Cache-Control") != "no-store" {
			t.Fatalf("stream response %d %v", resp.StatusCode, resp.Header)
		}
		br := bufio.NewReader(resp.Body)
		if got := readProxyFrame(t, br); got != frame {
			t.Fatalf("first frame = %q, want %q", got, frame)
		}
		return resp, br
	}

	// Browser disconnect: the frame arrived while the upstream was still open,
	// the stream outlives the short non-stream timeout, and cancel closes it.
	ctx, cancel := context.WithCancel(context.Background())
	resp, _ := open(ctx)
	time.Sleep(3 * p.timeout)
	select {
	case <-closed:
		t.Fatal("upstream stream closed before the browser cancelled")
	default:
	}
	cancel()
	_ = resp.Body.Close()
	waitProxySignal(t, closed, "upstream close after browser cancel")

	// Session revocation: the gateway aborts the browser stream and closes
	// the upstream connection; the browser sees a broken, not a clean, end.
	resp, br := open(context.Background())
	defer func() { _ = resp.Body.Close() }()
	close(revoke)
	waitProxySignal(t, closed, "upstream close after session revocation")
	if _, err := io.ReadAll(br); err == nil {
		t.Error("revoked stream ended cleanly instead of being aborted")
	}

	hits := runner.snapshot()
	if len(hits) != 2 {
		t.Fatalf("runner stream hits = %d, want 2", len(hits))
	}
	for _, hit := range hits {
		checkProxySignature(t, hit, proxyTestKey, http.MethodGet, "/runs/"+proxyTestRun+"/stream")
	}
}
