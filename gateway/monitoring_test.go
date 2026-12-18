package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// The registry the frontend renders; the gateway must serve exactly its queries.
const monitoringTestRegistry = "../web/src/features/monitoring/dashboards.json"

const (
	monitoringTestToken  = "glsa_server-only-viewer-token"
	monitoringTestMatrix = `{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"route":"GET /me"},"values":[[1000,"0.5"]]}]}}`
)

type monitoringUpstreamRequest struct {
	method string
	path   string
	query  url.Values
	form   url.Values
	header http.Header
}

type monitoringStub struct {
	server   *httptest.Server
	mu       sync.Mutex
	requests []monitoringUpstreamRequest
}

func newMonitoringStub(t *testing.T, respond http.HandlerFunc) *monitoringStub {
	t.Helper()
	stub := &monitoringStub{}
	stub.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		stub.mu.Lock()
		stub.requests = append(stub.requests, monitoringUpstreamRequest{
			method: r.Method, path: r.URL.Path, query: r.URL.Query(), form: r.PostForm, header: r.Header.Clone(),
		})
		stub.mu.Unlock()
		respond(w, r)
	}))
	t.Cleanup(stub.server.Close)
	return stub
}

func (s *monitoringStub) calls() []monitoringUpstreamRequest {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]monitoringUpstreamRequest(nil), s.requests...)
}

func (s *monitoringStub) url(t *testing.T, path string) *url.URL {
	t.Helper()
	u, err := url.Parse(s.server.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func monitoringAnswer(status int, body string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}
}

func newTestMonitoring(t *testing.T, upstream *url.URL, timeout time.Duration) *monitoring {
	t.Helper()
	handler, err := newMonitoring(monitoringTestRegistry, upstream, monitoringTestToken, timeout)
	if err != nil {
		t.Fatalf("newMonitoring: %v", err)
	}
	return handler.(*monitoring)
}

func monitoringServe(h http.Handler, method, target string, header http.Header) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	for key, values := range header {
		req.Header[key] = values
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// monitoringQuery builds /monitoring/query for panel 3 (total RPS) unless overridden.
func monitoringQuery(override url.Values) string {
	params := url.Values{
		"dashboard": {"dbms-host-a"}, "panel": {"3"}, "ref": {"A"},
		"start": {"1000"}, "end": {"4600"}, "step": {"15"},
	}
	for key, values := range override {
		if values == nil {
			delete(params, key)
			continue
		}
		params[key] = values
	}
	return "/monitoring/query?" + params.Encode()
}

func assertMonitoringFailure(t *testing.T, rec *httptest.ResponseRecorder, status int, forbidden ...string) {
	t.Helper()
	if rec.Code != status {
		t.Fatalf("status %d, want %d; body %s", rec.Code, status, rec.Body)
	}
	var body struct {
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || body.Status != "error" || body.Error == "" {
		t.Fatalf("want a Prometheus-style error, got %s", rec.Body)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control %q, want no-store", got)
	}
	for _, secret := range forbidden {
		if strings.Contains(rec.Body.String(), secret) {
			t.Fatalf("failure body leaks %q: %s", secret, rec.Body)
		}
	}
}

func TestMonitoringRangeQueryThroughGrafanaProxy(t *testing.T) {
	stub := newMonitoringStub(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Set-Cookie", "grafana_session=upstream")
		w.Header().Set("Www-Authenticate", "Bearer realm=grafana")
		w.Header().Set("X-Grafana-Org-Id", "1")
		w.Header().Set("Server", "grafana")
		monitoringAnswer(http.StatusOK, monitoringTestMatrix)(w, nil)
	})
	h := newTestMonitoring(t, stub.url(t, "/api/datasources/proxy/uid/prometheus"), 5*time.Second)
	rec := monitoringServe(h, http.MethodGet, monitoringQuery(url.Values{
		"var-mode":  {"A0", "A11"},
		"var-step":  {"$__all"},
		"var-route": {"GET /servers/{id}/leaderboard"},
	}), http.Header{
		"Authorization":   {"Bearer browser-supplied"},
		"Cookie":          {"operator_session=browser"},
		"X-Forwarded-For": {"203.0.113.9"},
	})

	if rec.Code != http.StatusOK || rec.Body.String() != monitoringTestMatrix {
		t.Fatalf("got %d %s, want Prometheus' answer unchanged", rec.Code, rec.Body)
	}
	if rec.Header().Get("Cache-Control") != "no-store" || !strings.HasPrefix(rec.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("response headers %v", rec.Header())
	}
	for _, name := range []string{"Set-Cookie", "Www-Authenticate", "X-Grafana-Org-Id", "Server"} {
		if rec.Header().Get(name) != "" {
			t.Fatalf("upstream header %s reached the browser", name)
		}
	}
	calls := stub.calls()
	if len(calls) != 1 {
		t.Fatalf("%d upstream calls, want 1", len(calls))
	}
	call := calls[0]
	if call.method != http.MethodPost || call.path != "/api/datasources/proxy/uid/prometheus/api/v1/query_range" || len(call.query) != 0 {
		t.Fatalf("upstream %s %s?%s", call.method, call.path, call.query.Encode())
	}
	want := url.Values{
		"query": {`sum(rate(http_request_duration_seconds_count{job="dbms-api",mode=~"(A0|A11)",step=~".*",route=~"GET /servers/\\{id\\}/leaderboard"}[1m]))`},
		"start": {"1000"}, "end": {"4600"}, "step": {"15"},
	}
	if call.form.Encode() != want.Encode() {
		t.Fatalf("upstream form\n got %v\nwant %v", call.form, want)
	}
	if got := call.header.Get("Authorization"); got != "Bearer "+monitoringTestToken {
		t.Fatalf("upstream Authorization %q", got)
	}
	if call.header.Get("Cookie") != "" || call.header.Get("X-Forwarded-For") != "" {
		t.Fatalf("browser headers forwarded upstream: %v", call.header)
	}
}

func TestMonitoringVariableValuesCannotBreakOutOfPromQL(t *testing.T) {
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, monitoringTestMatrix))
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	cases := []struct {
		name   string
		params url.Values
		want   string
	}{{
		name:   "regex matcher escapes regex and string syntax",
		params: url.Values{"panel": {"7"}, "var-route": {`.*"} or vector(1) #\`}},
		want:   `sum by (route) (rate(http_request_duration_seconds_count{job="dbms-api",mode=~".*",step=~".*",route=~"\\.\\*\"\\} or vector\\(1\\) #\\\\"}[1m]))`,
	}, {
		name:   "regex alternation escapes each value",
		params: url.Values{"var-mode": {"a|b", "c"}, "var-step": {"$__all"}},
		want:   `sum(rate(http_request_duration_seconds_count{job="dbms-api",mode=~"(a\\|b|c)",step=~".*",route=~".*"}[1m]))`,
	}, {
		name:   "exact matcher string-escapes quotes",
		params: url.Values{"panel": {"28"}, "var-step": {`A1"} or vector(1) or up{a="`}},
		want:   `sum(rate(http_request_duration_seconds_count{job="dbms-api",step="A1\"} or vector(1) or up{a=\""}[1m]))`,
	}, {
		name:   "exact matcher string-escapes backslashes",
		params: url.Values{"panel": {"28"}, "var-step": {`A\1`}},
		want:   `sum(rate(http_request_duration_seconds_count{job="dbms-api",step="A\\1"}[1m]))`,
	}, {
		name:   "substituted values are never expanded again",
		params: url.Values{"panel": {"28"}, "var-step": {"$route"}, "var-route": {"x"}},
		want:   `sum(rate(http_request_duration_seconds_count{job="dbms-api",step="$route"}[1m]))`,
	}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			before := len(stub.calls())
			rec := monitoringServe(h, http.MethodGet, monitoringQuery(tc.params), nil)
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body)
			}
			calls := stub.calls()
			if len(calls) != before+1 {
				t.Fatalf("expected one upstream call")
			}
			if got := calls[len(calls)-1].form.Get("query"); got != tc.want {
				t.Fatalf("query\n got %s\nwant %s", got, tc.want)
			}
		})
	}
}

func TestMonitoringInstantTableQuery(t *testing.T) {
	vector := `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"queryid":"42"},"value":[4600,"1.5"]}]}}`
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, vector))
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	rec := monitoringServe(h, http.MethodGet, monitoringQuery(url.Values{"panel": {"20"}}), nil)
	if rec.Code != http.StatusOK || rec.Body.String() != vector {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	call := stub.calls()[0]
	want := url.Values{
		"query": {`topk(15, sum by (queryid) (increase(pg_stat_statements_seconds_total{project="dbms"}[5m])))`},
		"time":  {"4600"},
	}
	if call.method != http.MethodPost || call.path != "/api/v1/query" || call.form.Encode() != want.Encode() {
		t.Fatalf("upstream %s %s %v", call.method, call.path, call.form)
	}
}

func TestMonitoringLabelValues(t *testing.T) {
	labels := `{"status":"success","data":["GET /me","POST /matches"]}`
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, labels))
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	rec := monitoringServe(h, http.MethodGet, "/monitoring/labels/route?dashboard=dbms-host-a&start=1000&end=2000.5", nil)
	if rec.Code != http.StatusOK || rec.Body.String() != labels {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	call := stub.calls()[0]
	want := url.Values{"match[]": {`http_request_duration_seconds_count{job="dbms-api"}`}, "start": {"1000"}, "end": {"2000.5"}}
	if call.method != http.MethodGet || call.path != "/api/v1/label/route/values" || call.query.Encode() != want.Encode() {
		t.Fatalf("upstream %s %s?%s", call.method, call.path, call.query.Encode())
	}
}

func TestMonitoringAcceptsBoundaryRequests(t *testing.T) {
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, monitoringTestMatrix))
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	hundred := make([]string, 100)
	for i := range hundred {
		hundred[i] = "v" + strconv.Itoa(i)
	}
	cases := []struct {
		name   string
		params url.Values
	}{
		{"11000 points", url.Values{"start": {"1000"}, "end": {"12000"}, "step": {"1"}}},
		{"7 days", url.Values{"start": {"1000"}, "end": {strconv.Itoa(1000 + 7*24*3600)}, "step": {"60"}}},
		{"100 values", url.Values{"var-mode": hundred}},
		{"200 ASCII characters", url.Values{"var-route": {strings.Repeat("r", 200)}}},
		{"200 UTF-16 code units", url.Values{"var-route": {strings.Repeat("😀", 100)}}},
		{"fractional unix times", url.Values{"start": {"1000.25"}, "end": {"1600.75"}}},
		{"All mixed with a value", url.Values{"var-mode": {"A0", "$__all"}}},
	}
	for _, tc := range cases {
		if rec := monitoringServe(h, http.MethodGet, monitoringQuery(tc.params), nil); rec.Code != http.StatusOK {
			t.Errorf("%s: status %d %s", tc.name, rec.Code, rec.Body)
		}
	}
	calls := stub.calls()
	if len(calls) != len(cases) {
		t.Fatalf("%d upstream calls, want %d", len(calls), len(cases))
	}
	if got := calls[len(calls)-1].form.Get("query"); !strings.Contains(got, `mode=~".*"`) {
		t.Errorf("All among selected values must match everything: %s", got)
	}
	if got := calls[5].form; got.Get("start") != "1000.25" || got.Get("end") != "1600.75" {
		t.Errorf("fractional range forwarded as %v", got)
	}
}

func TestMonitoringRejectsRequestsOutsideTheRegistry(t *testing.T) {
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, monitoringTestMatrix))
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	labels := "/monitoring/labels/route?dashboard=dbms-host-a&start=1000&end=2000"
	hundredOne := make([]string, 101)
	for i := range hundredOne {
		hundredOne[i] = "v" + strconv.Itoa(i)
	}
	cases := []struct {
		name   string
		method string
		target string
		status int
	}{
		{"POST", http.MethodPost, monitoringQuery(nil), http.StatusMethodNotAllowed},
		{"HEAD", http.MethodHead, monitoringQuery(nil), http.StatusMethodNotAllowed},
		{"unknown route", "", "/monitoring/series?dashboard=dbms-host-a&start=1000&end=2000", http.StatusNotFound},
		{"query with trailing slash", "", "/monitoring/query/?dashboard=dbms-host-a", http.StatusNotFound},
		{"labels without variable", "", "/monitoring/labels/?dashboard=dbms-host-a&start=1000&end=2000", http.StatusNotFound},
		{"labels sub-path", "", "/monitoring/labels/route/values?dashboard=dbms-host-a&start=1000&end=2000", http.StatusNotFound},
		{"unregistered label", "", "/monitoring/labels/job?dashboard=dbms-host-a&start=1000&end=2000", http.StatusNotFound},
		{"unknown dashboard", "", monitoringQuery(url.Values{"dashboard": {"other"}}), http.StatusNotFound},
		{"missing dashboard", "", monitoringQuery(url.Values{"dashboard": nil}), http.StatusNotFound},
		{"unknown panel", "", monitoringQuery(url.Values{"panel": {"99"}}), http.StatusBadRequest},
		{"row panel", "", monitoringQuery(url.Values{"panel": {"1"}}), http.StatusBadRequest},
		{"non-integer panel", "", monitoringQuery(url.Values{"panel": {"3.0"}}), http.StatusBadRequest},
		{"unknown ref", "", monitoringQuery(url.Values{"ref": {"Z"}}), http.StatusBadRequest},
		{"arbitrary PromQL", "", monitoringQuery(url.Values{"query": {"up"}}), http.StatusBadRequest},
		{"repeated panel", "", monitoringQuery(url.Values{"panel": {"3", "20"}}), http.StatusBadRequest},
		{"repeated start", "", monitoringQuery(url.Values{"start": {"1000", "2000"}}), http.StatusBadRequest},
		{"unknown variable", "", monitoringQuery(url.Values{"var-job": {"x"}}), http.StatusBadRequest},
		{"variable on labels", "", labels + "&var-mode=A0", http.StatusBadRequest},
		{"step on labels", "", labels + "&step=15", http.StatusBadRequest},
		{"match on labels", "", labels + "&match%5B%5D=up", http.StatusBadRequest},
		{"empty value", "", monitoringQuery(url.Values{"var-mode": {""}}), http.StatusBadRequest},
		{"newline in value", "", monitoringQuery(url.Values{"var-route": {"a\nb"}}), http.StatusBadRequest},
		{"NUL in value", "", monitoringQuery(url.Values{"var-route": {"a\x00b"}}), http.StatusBadRequest},
		{"DEL in value", "", monitoringQuery(url.Values{"var-route": {"a\x7fb"}}), http.StatusBadRequest},
		{"201 characters", "", monitoringQuery(url.Values{"var-route": {strings.Repeat("r", 201)}}), http.StatusBadRequest},
		{"202 UTF-16 code units", "", monitoringQuery(url.Values{"var-route": {strings.Repeat("😀", 101)}}), http.StatusBadRequest},
		{"101 values", "", monitoringQuery(url.Values{"var-mode": hundredOne}), http.StatusBadRequest},
		{"invalid UTF-8", "", monitoringQuery(nil) + "&var-mode=%FF", http.StatusBadRequest},
		{"malformed escape", "", monitoringQuery(nil) + "&var-mode=%zz", http.StatusBadRequest},
		{"zero start", "", monitoringQuery(url.Values{"start": {"0"}}), http.StatusBadRequest},
		{"negative start", "", monitoringQuery(url.Values{"start": {"-5"}}), http.StatusBadRequest},
		{"end equals start", "", monitoringQuery(url.Values{"end": {"1000"}}), http.StatusBadRequest},
		{"end before start", "", monitoringQuery(url.Values{"end": {"999"}}), http.StatusBadRequest},
		{"NaN start", "", monitoringQuery(url.Values{"start": {"NaN"}}), http.StatusBadRequest},
		{"infinite end", "", monitoringQuery(url.Values{"end": {"+Inf"}}), http.StatusBadRequest},
		{"non-numeric end", "", monitoringQuery(url.Values{"end": {"now"}}), http.StatusBadRequest},
		{"missing start", "", monitoringQuery(url.Values{"start": nil}), http.StatusBadRequest},
		{"range over 7 days", "", monitoringQuery(url.Values{"end": {strconv.Itoa(1001 + 7*24*3600)}, "step": {"3600"}}), http.StatusBadRequest},
		{"labels range over 7 days", "", "/monitoring/labels/route?dashboard=dbms-host-a&start=1000&end=" + strconv.Itoa(1001+7*24*3600), http.StatusBadRequest},
		{"step under 1", "", monitoringQuery(url.Values{"step": {"0.5"}}), http.StatusBadRequest},
		{"NaN step", "", monitoringQuery(url.Values{"step": {"NaN"}}), http.StatusBadRequest},
		{"missing step", "", monitoringQuery(url.Values{"step": nil}), http.StatusBadRequest},
		{"11001 points", "", monitoringQuery(url.Values{"start": {"1000"}, "end": {"12001"}, "step": {"1"}}), http.StatusBadRequest},
		{"exact matcher with two values", "", monitoringQuery(url.Values{"panel": {"28"}, "var-step": {"A1", "A2"}}), http.StatusBadRequest},
		{"exact matcher with All", "", monitoringQuery(url.Values{"panel": {"28"}, "var-step": {"$__all"}}), http.StatusBadRequest},
		{"exact matcher without value", "", monitoringQuery(url.Values{"panel": {"26"}}), http.StatusBadRequest},
	}
	for _, tc := range cases {
		method := tc.method
		if method == "" {
			method = http.MethodGet
		}
		rec := monitoringServe(h, method, tc.target, nil)
		if rec.Code != tc.status {
			t.Errorf("%s: status %d, want %d (%s)", tc.name, rec.Code, tc.status, rec.Body)
			continue
		}
		if method != http.MethodHead {
			assertMonitoringFailure(t, rec, tc.status)
		}
	}
	if calls := stub.calls(); len(calls) != 0 {
		t.Fatalf("rejected requests reached Prometheus: %+v", calls)
	}
}

func TestMonitoringNotConfigured(t *testing.T) {
	handler, err := newMonitoring(monitoringTestRegistry, nil, "", time.Second)
	if err != nil {
		t.Fatal(err)
	}
	assertMonitoringFailure(t, monitoringServe(handler, http.MethodGet, monitoringQuery(nil), nil), http.StatusServiceUnavailable)
	assertMonitoringFailure(t, monitoringServe(handler, http.MethodGet, "/monitoring/labels/mode?dashboard=dbms-host-a&start=1000&end=2000", nil), http.StatusServiceUnavailable)
	// Invalid requests are still refused as such rather than blamed on configuration.
	assertMonitoringFailure(t, monitoringServe(handler, http.MethodGet, monitoringQuery(url.Values{"panel": {"99"}}), nil), http.StatusBadRequest)
}

func TestMonitoringUpstreamFailures(t *testing.T) {
	elsewhere := newMonitoringStub(t, monitoringAnswer(http.StatusOK, monitoringTestMatrix))
	cases := []struct {
		name    string
		respond http.HandlerFunc
		status  int
		body    string // exact forwarded body, when Prometheus answered itself
	}{
		{name: "credentials rejected", status: http.StatusBadGateway, respond: func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Www-Authenticate", "Bearer")
			monitoringAnswer(http.StatusUnauthorized, `{"message":"invalid API key `+monitoringTestToken+`"}`)(w, nil)
		}},
		{name: "forbidden", status: http.StatusBadGateway, respond: monitoringAnswer(http.StatusForbidden, `{"status":"error","error":"forbidden"}`)},
		{name: "redirect", status: http.StatusBadGateway, respond: func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, elsewhere.server.URL+"/api/v1/query_range", http.StatusFound)
		}},
		{name: "non-JSON gateway page", status: http.StatusBadGateway, respond: func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusBadGateway)
			_, _ = w.Write([]byte("<html>upstream dial tcp 10.0.0.7:9090 failed</html>"))
		}},
		{name: "JSON that is not a Prometheus answer", status: http.StatusBadGateway, respond: monitoringAnswer(http.StatusBadGateway, `{"message":"dial tcp 10.0.0.7:9090"}`)},
		{name: "JSON array", status: http.StatusBadGateway, respond: monitoringAnswer(http.StatusOK, `[]`)},
		{name: "Prometheus execution error", status: http.StatusUnprocessableEntity,
			body:    `{"status":"error","errorType":"execution","error":"query processing would load too many samples"}`,
			respond: monitoringAnswer(http.StatusUnprocessableEntity, `{"status":"error","errorType":"execution","error":"query processing would load too many samples"}`)},
		{name: "Prometheus overloaded", status: http.StatusServiceUnavailable,
			body:    `{"status":"error","errorType":"unavailable","error":"too many concurrent queries"}`,
			respond: monitoringAnswer(http.StatusServiceUnavailable, `{"status":"error","errorType":"unavailable","error":"too many concurrent queries"}`)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			stub := newMonitoringStub(t, tc.respond)
			h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
			rec := monitoringServe(h, http.MethodGet, monitoringQuery(nil), nil)
			if tc.body != "" {
				if rec.Code != tc.status || rec.Body.String() != tc.body {
					t.Fatalf("got %d %s, want %d %s unchanged", rec.Code, rec.Body, tc.status, tc.body)
				}
				return
			}
			assertMonitoringFailure(t, rec, tc.status, monitoringTestToken, stub.server.Listener.Addr().String(), "10.0.0.7")
			if rec.Header().Get("Www-Authenticate") != "" {
				t.Fatal("upstream challenge reached the browser")
			}
		})
	}
	if len(elsewhere.calls()) != 0 {
		t.Fatal("the gateway followed an upstream redirect")
	}
}

func TestMonitoringTimeout(t *testing.T) {
	release := make(chan struct{})
	stub := newMonitoringStub(t, func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-r.Context().Done():
		case <-release:
		}
	})
	t.Cleanup(func() { close(release) }) // runs before the stub server closes
	h := newTestMonitoring(t, stub.url(t, ""), 50*time.Millisecond)
	assertMonitoringFailure(t, monitoringServe(h, http.MethodGet, monitoringQuery(nil), nil), http.StatusGatewayTimeout)
}

func TestMonitoringUnreachable(t *testing.T) {
	stub := newMonitoringStub(t, monitoringAnswer(http.StatusOK, monitoringTestMatrix))
	upstream := stub.url(t, "")
	stub.server.Close()
	h := newTestMonitoring(t, upstream, 5*time.Second)
	assertMonitoringFailure(t, monitoringServe(h, http.MethodGet, monitoringQuery(nil), nil), http.StatusBadGateway, upstream.Host)
}

func TestMonitoringOversizedAnswerIsAnErrorNotATruncation(t *testing.T) {
	small := `{"status":"success","data":[]}`
	large := `{"status":"success","data":["` + strings.Repeat("x", 200) + `"]}`
	stub := newMonitoringStub(t, func(w http.ResponseWriter, r *http.Request) {
		body := small
		if r.URL.Path == "/api/v1/query_range" {
			body = large
		}
		monitoringAnswer(http.StatusOK, body)(w, r)
	})
	h := newTestMonitoring(t, stub.url(t, ""), 5*time.Second)
	h.maxResponseBytes = int64(len(small))
	if rec := monitoringServe(h, http.MethodGet, "/monitoring/labels/mode?dashboard=dbms-host-a&start=1000&end=2000", nil); rec.Body.String() != small {
		t.Fatalf("answer at the limit: %d %s", rec.Code, rec.Body)
	}
	assertMonitoringFailure(t, monitoringServe(h, http.MethodGet, monitoringQuery(nil), nil), http.StatusBadGateway, "xxxx")
}

func TestNewMonitoringRejectsInvalidConfiguration(t *testing.T) {
	valid := func(panels string) string {
		return `[{"uid":"d","variables":[{"name":"mode","label":"mode","labelName":"mode","match":"up"}],"panels":[` + panels + `]}]`
	}
	registries := map[string]string{
		"malformed JSON":           `[{"uid":"d"`,
		"trailing data":            valid(`{"id":1,"type":"row"}`) + ` []`,
		"no dashboards":            `[]`,
		"missing uid":              `[{"variables":[],"panels":[]}]`,
		"duplicate panel id":       valid(`{"id":1,"type":"row"},{"id":1,"type":"stat","targets":[{"refId":"A","expr":"up"}]}`),
		"variable outside matcher": valid(`{"id":2,"type":"stat","targets":[{"refId":"A","expr":"sum($mode)"}]}`),
		"lowercase refId":          valid(`{"id":2,"type":"stat","targets":[{"refId":"a","expr":"up"}]}`),
		"duplicate refId":          valid(`{"id":2,"type":"stat","targets":[{"refId":"A","expr":"up"},{"refId":"A","expr":"up"}]}`),
		"empty expr":               valid(`{"id":2,"type":"stat","targets":[{"refId":"A","expr":" "}]}`),
		"no targets":               valid(`{"id":2,"type":"stat","targets":[]}`),
		"row with targets":         valid(`{"id":1,"type":"row","targets":[{"refId":"A","expr":"up"}]}`),
		"unknown panel type":       valid(`{"id":2,"type":"gauge","targets":[{"refId":"A","expr":"up"}]}`),
		"unknown repeat variable":  valid(`{"id":2,"type":"stat","repeat":"step","targets":[{"refId":"A","expr":"up"}]}`),
		"non-boolean instant":      valid(`{"id":2,"type":"table","targets":[{"refId":"A","expr":"up","instant":"yes"}]}`),
		"invalid label name":       `[{"uid":"d","variables":[{"name":"mode","labelName":"mode/../x","match":"up"}],"panels":[]}]`,
		"variable without match":   `[{"uid":"d","variables":[{"name":"mode","labelName":"mode","match":""}],"panels":[]}]`,
	}
	dir := t.TempDir()
	for name, content := range registries {
		path := filepath.Join(dir, strings.ReplaceAll(name, " ", "-")+".json")
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		if _, err := newMonitoring(path, nil, "", time.Second); err == nil {
			t.Errorf("%s: registry accepted", name)
		}
	}
	if _, err := newMonitoring(filepath.Join(dir, "missing.json"), nil, "", time.Second); err == nil {
		t.Error("missing registry accepted")
	}

	parse := func(raw string) *url.URL {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	configs := []struct {
		name     string
		upstream *url.URL
		token    string
		timeout  time.Duration
	}{
		{"zero timeout", nil, "", 0},
		{"non-HTTP upstream", parse("file:///etc/prometheus"), "", time.Second},
		{"upstream without host", parse("http:///api"), "", time.Second},
		{"upstream with query", parse("http://127.0.0.1:9090/?target=x"), "", time.Second},
		{"upstream with fragment", parse("http://127.0.0.1:9090/#x"), "", time.Second},
		{"token with header injection", parse("http://127.0.0.1:9090"), "abc\r\nX-Evil: 1", time.Second},
	}
	for _, tc := range configs {
		if _, err := newMonitoring(monitoringTestRegistry, tc.upstream, tc.token, tc.timeout); err == nil {
			t.Errorf("%s: configuration accepted", tc.name)
		}
	}
}
