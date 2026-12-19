package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOperatorConfiguration(t *testing.T) {
	base := map[string]string{"K6_RUNNER_HMAC_KEY": "local-gateway-test-key", "EXPLAIN_HMAC_KEY": "local-explain-test-key"}
	// Unset names fall back to base, so each case only names what it changes.
	read := func(values map[string]string) (config, error) {
		return configFromEnv(func(name string) (string, bool) {
			if value, ok := values[name]; ok {
				return value, true
			}
			value, ok := base[name]
			return value, ok
		})
	}
	cfg, err := read(base)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.addr != "127.0.0.1:3000" || cfg.origin != "http://127.0.0.1:3000" || strings.Join(cfg.modes, ",") != "1,2" {
		t.Fatalf("unexpected safe defaults: addr=%s origin=%s modes=%v", cfg.addr, cfg.origin, cfg.modes)
	}
	for _, addr := range []string{"127.0.0.1:80", "[::1]:80"} {
		value, err := read(map[string]string{"K6_RUNNER_HMAC_KEY": base["K6_RUNNER_HMAC_KEY"], "GATEWAY_ADDR": addr})
		if err != nil || value.addr != addr || value.origin != "http://"+strings.TrimSuffix(addr, ":80") {
			t.Fatalf("default HTTP port must use browser-canonical authority: %+v %v", value, err)
		}
	}
	for _, entry := range []struct{ key, value string }{
		{"GATEWAY_ADDR", "0.0.0.0:3000"}, {"GATEWAY_ADDR", "localhost:3000"}, {"GATEWAY_ADDR", "192.0.2.1:3000"}, {"GATEWAY_ADDR", "127.0.0.1:0"},
		{"GATEWAY_API_URL", "http://user:password@host-a:8080"}, {"GATEWAY_API_URL", "http://host-a:8080/?target=elsewhere"},
		{"GATEWAY_API_URL", "file:///etc/passwd"}, {"GATEWAY_API_URL", "http://host-a:8080/api"},
		{"GATEWAY_RUNNER_URL", "http://example.com:7070"}, {"GATEWAY_RUNNER_URL", "http://localhost:7070"},
		{"GATEWAY_API_MODES", "1,A9"}, {"GATEWAY_API_MODES", "mode2"}, {"GATEWAY_API_MODES", "1,1"},
		{"GATEWAY_UPSTREAM_TIMEOUT", "0s"}, {"GATEWAY_UPSTREAM_TIMEOUT", ""}, {"K6_RUNNER_HMAC_KEY", ""}, {"EXPLAIN_HMAC_KEY", ""},
		{"GATEWAY_PUBLIC_ORIGIN", "http://dbms.example.com"}, {"GATEWAY_PUBLIC_ORIGIN", "https://dbms.example.com/app"},
		{"GATEWAY_PUBLIC_ORIGIN", "https://user@dbms.example.com"}, {"GATEWAY_PUBLIC_ORIGIN", "https://dbms.example.com?x=1"}, {"GATEWAY_PUBLIC_ORIGIN", "dbms.example.com"},
	} {
		t.Run(entry.key+"="+entry.value, func(t *testing.T) {
			values := map[string]string{"K6_RUNNER_HMAC_KEY": base["K6_RUNNER_HMAC_KEY"], entry.key: entry.value}
			if _, err := read(values); err == nil {
				t.Fatal("unsafe operator configuration accepted")
			}
		})
	}
	cfg, err = read(map[string]string{"K6_RUNNER_HMAC_KEY": " key with whitespace ", "GATEWAY_API_MODES": "", "GATEWAY_ADDR": "[::1]:3000"})
	if err != nil || cfg.modes == nil || len(cfg.modes) != 0 || string(cfg.runnerKey) != " key with whitespace " {
		t.Fatalf("explicit empty modes or exact signing bytes lost: %v", err)
	}
	cfg, err = read(map[string]string{"K6_RUNNER_HMAC_KEY": base["K6_RUNNER_HMAC_KEY"], "GATEWAY_API_MODES": "2,A1b,A8b,3,A12,A13", "PROMETHEUS_URL": "http://127.0.0.1:9090", "GRAFANA_URL": "http://127.0.0.1:30300", "GRAFANA_TOKEN": "test-viewer"})
	if err != nil || cfg.monitoringURL.String() != "http://127.0.0.1:9090" || cfg.grafanaToken != "" {
		t.Fatalf("explicit optional modes/Prometheus precedence: %v", err)
	}
	cfg, err = read(map[string]string{"K6_RUNNER_HMAC_KEY": base["K6_RUNNER_HMAC_KEY"], "GRAFANA_URL": "http://127.0.0.1:30300/grafana/", "GRAFANA_TOKEN": "test-viewer"})
	if err != nil || cfg.monitoringURL.Path != "/grafana/api/datasources/proxy/uid/prometheus" || cfg.grafanaToken != "test-viewer" {
		t.Fatalf("fixed Grafana proxy selection: %v", err)
	}
	cfg, err = read(map[string]string{"GATEWAY_PUBLIC_ORIGIN": "https://DBMS.example.com/"})
	if err != nil || cfg.origin != "https://dbms.example.com" || cfg.addr != "127.0.0.1:3000" {
		t.Fatalf("public origin must replace the loopback origin and keep the loopback listener: %+v %v", cfg, err)
	}
}

// A gateway behind a TLS tunnel accepts only its public origin and always marks the session cookie Secure.
func TestGatewayPublicOrigin(t *testing.T) {
	g := gatewayFixtureWithOrigin(t, "https://dbms.example.com")
	bootstrap := func(host, origin string) *httptest.ResponseRecorder {
		r := gatewayTestRequest("/session")
		r.Host = host
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w
	}
	w := bootstrap("dbms.example.com", "https://dbms.example.com")
	cookies := w.Result().Cookies()
	if w.Code != http.StatusOK || len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly {
		t.Fatalf("public bootstrap: %d %+v", w.Code, cookies)
	}
	for _, entry := range []struct{ host, origin string }{
		{"127.0.0.1:3000", "http://127.0.0.1:3000"},     // loopback no longer trusted once public
		{"dbms.example.com", "http://dbms.example.com"}, // downgraded scheme
		{"dbms.example.com", "https://evil.example"},    // cross-site
		{"evil.example", "https://dbms.example.com"},    // foreign Host
	} {
		if w := bootstrap(entry.host, entry.origin); w.Code != http.StatusForbidden {
			t.Fatalf("%s %s accepted: %d", entry.host, entry.origin, w.Code)
		}
	}
}

// With GATEWAY_SITE_PIN every page and route stays behind the PIN form until a correct PIN sets the pass cookie.
func TestGatewaySitePin(t *testing.T) {
	g := gatewayFixtureWithOrigin(t, "https://dbms.example.com")
	g.pin = newSitePin("121926", true)
	request := func(method, target, body string, cookies ...*http.Cookie) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, target, strings.NewReader(body))
		r.Host = "dbms.example.com"
		if method == http.MethodPost {
			r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
			r.Header.Set("Origin", "https://dbms.example.com")
			r.Header.Set("Sec-Fetch-Site", "same-origin")
		}
		for _, c := range cookies {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w
	}
	if w := request(http.MethodGet, "/admin", ""); w.Code != 200 || !strings.Contains(w.Body.String(), `action="/site-login"`) || strings.Contains(w.Body.String(), "Local operator") {
		t.Fatalf("page without pass must be the PIN form, not the app: %d", w.Code)
	} else if got := w.Header().Get("Referrer-Policy"); got != "same-origin" {
		// no-referrer makes browsers post the form with "Origin: null", which the login rejects.
		t.Fatalf("PIN page Referrer-Policy = %q, want same-origin", got)
	}
	if w := request(http.MethodGet, "/assets/app.js", ""); strings.Contains(w.Body.String(), "console.log") {
		t.Fatal("asset served without pass")
	}
	if w := request(http.MethodGet, "/api/me", ""); w.Code != http.StatusUnauthorized {
		t.Fatalf("API without pass: %d", w.Code)
	}
	if w := request(http.MethodPost, "/site-login", "pin=000000&next=/admin"); w.Code != http.StatusUnauthorized || len(w.Result().Cookies()) != 0 {
		t.Fatalf("wrong PIN: %d", w.Code)
	}
	cross := httptest.NewRequest(http.MethodPost, "/site-login", strings.NewReader("pin=121926"))
	cross.Host = "dbms.example.com"
	cross.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	cross.Header.Set("Origin", "https://evil.example")
	cross.Header.Set("Sec-Fetch-Site", "cross-site")
	crossW := httptest.NewRecorder()
	g.ServeHTTP(crossW, cross)
	if crossW.Code != http.StatusForbidden || len(crossW.Result().Cookies()) != 0 {
		t.Fatalf("cross-site PIN post accepted: %d", crossW.Code)
	}
	w := request(http.MethodPost, "/site-login", "pin=121926&next=//evil.example")
	cookies := w.Result().Cookies()
	if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/" || len(cookies) != 1 || !cookies[0].Secure || !cookies[0].HttpOnly {
		t.Fatalf("correct PIN: %d %q %+v", w.Code, w.Header().Get("Location"), cookies)
	}
	if w := request(http.MethodGet, "/admin", "", cookies[0]); !strings.Contains(w.Body.String(), "Local operator") {
		t.Fatal("pass cookie did not open the app")
	}
	for requested, want := range map[string]string{"/admin/metrics": "/admin/metrics", "/app/servers/1": "/app", "https://evil.example": "/", "/adminx": "/"} {
		if got := landingPage(requested); got != want {
			t.Fatalf("landingPage(%q) = %q, want %q", requested, got, want)
		}
	}
	forged := &http.Cookie{Name: sitePassCookie, Value: "9999999999.00"}
	if w := request(http.MethodGet, "/admin", "", forged); strings.Contains(w.Body.String(), "Local operator") {
		t.Fatal("forged pass accepted")
	}
	for range sitePinAttempts {
		request(http.MethodPost, "/site-login", "pin=111111")
	}
	if w := request(http.MethodPost, "/site-login", "pin=121926"); w.Code != http.StatusTooManyRequests {
		t.Fatalf("attempt limit not enforced: %d", w.Code)
	}
}

func gatewayFixture(t *testing.T) *gateway {
	t.Helper()
	return gatewayFixtureWithOrigin(t, "http://127.0.0.1:3000")
}

func gatewayFixtureWithOrigin(t *testing.T, origin string) *gateway {
	t.Helper()
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "assets"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html><title>Local operator</title>"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app.js"), []byte("console.log('asset');"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", ".env"), []byte("not public"), 0o600); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "private.txt")
	if err := os.WriteFile(outside, []byte("outside-private"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "assets", "escape.txt")); err != nil {
		t.Fatal(err)
	}
	apiURL, _ := url.Parse("http://127.0.0.1:9")
	runnerURL, _ := url.Parse("http://127.0.0.1:7070")
	g, err := newGateway(config{addr: "127.0.0.1:3000", origin: origin, webDir: dir, registryPath: "../web/src/features/monitoring/dashboards.json", apiURL: apiURL, runnerURL: runnerURL, runnerKey: []byte("local-test"), explainKey: []byte("local-explain-test"), modes: []string{"1", "2"}, timeout: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(g.Close)
	return g
}

func gatewayTestRequest(target string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, target, nil)
	r.Host = "127.0.0.1:3000"
	return r
}

func TestGatewayStaticAndBrowserBoundary(t *testing.T) {
	g := gatewayFixture(t)
	for _, entry := range []struct {
		path   string
		status int
	}{
		{"/", 200}, {"/app", 200}, {"/app/servers/999/channels/777", 200}, {"/admin", 200}, {"/admin/metrics", 200}, {"/demo", 200},
		{"/assets/app.js", 200}, {"/assets/escape.txt", 404}, {"/assets/.env", 404}, {"/.env", 404}, {"/mockServiceWorker.js", 404},
		{"/api/no-such-route", 403}, {"/runner/no-such-route", 403}, {"/monitoring/query", 403}, {"/demo-runner/config", 403}, {"/api/../admin", 400}, {"/api/servers/1%2f2/channels", 400},
	} {
		t.Run(entry.path, func(t *testing.T) {
			r := gatewayTestRequest(entry.path)
			w := httptest.NewRecorder()
			g.ServeHTTP(w, r)
			if w.Code != entry.status {
				t.Fatalf("got %d, want %d: %s", w.Code, entry.status, w.Body.String())
			}
			if w.Header().Get("X-Frame-Options") != "DENY" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
				t.Fatal("framing protection missing")
			}
			if strings.Contains(w.Body.String(), "outside-private") || w.Header().Get("Access-Control-Allow-Origin") != "" {
				t.Fatal("static boundary leaked data or enabled CORS")
			}
		})
	}
	r := gatewayTestRequest("/")
	r.Host = "rebinding.example:3000"
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != http.StatusForbidden {
		t.Fatal("rebinding host accepted")
	}
	for _, path := range []string{"/api/me", "/runner/runs/20261218T120000Z-000001"} {
		r := gatewayTestRequest(path)
		r.Header.Set("Sec-Fetch-Site", "same-origin")
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		if w.Code != 401 || strings.Contains(w.Body.String(), "<!doctype") {
			t.Fatalf("unauthenticated dynamic path became HTML or reached upstream: %d", w.Code)
		}
	}
	r = gatewayTestRequest("/monitoring/query?dashboard=dbms-host-a&panel=2&ref=A&start=100&end=200&step=1")
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	w = httptest.NewRecorder()
	g.ServeHTTP(w, r)
	var body struct {
		Status string `json:"status"`
		Error  string `json:"error"`
	}
	if err := json.NewDecoder(w.Result().Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if w.Code != 503 || body.Status != "error" || !strings.Contains(strings.ToLower(body.Error), "not configured") {
		t.Fatalf("session-free unconfigured monitoring must be an honest 503: %d %+v", w.Code, body)
	}
}

func TestGatewayAcceptsCanonicalDefaultPortHost(t *testing.T) {
	g := gatewayFixture(t)
	g.cfg.addr = "127.0.0.1:80"
	g.cfg.origin = "http://127.0.0.1"
	r := gatewayTestRequest("/session")
	r.Host = "127.0.0.1"
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	r.Header.Set("Origin", "http://127.0.0.1")
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != http.StatusOK || len(w.Result().Cookies()) != 1 {
		t.Fatalf("browser default-port bootstrap rejected: %d %s", w.Code, w.Body.String())
	}
}

func TestGatewayHeadDoesNotReturnAssetBody(t *testing.T) {
	g := gatewayFixture(t)
	server := httptest.NewServer(g)
	defer server.Close()
	r, err := http.NewRequest(http.MethodHead, server.URL+"/app", nil)
	if err != nil {
		t.Fatal(err)
	}
	r.Host = g.cfg.addr
	response, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != 200 || len(body) != 0 {
		t.Fatalf("HEAD returned %d and %d body bytes", response.StatusCode, len(body))
	}
}
