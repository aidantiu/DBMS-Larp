package main

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// proxyMaxBody matches the runner's 1 MiB request bound; larger bodies are
// rejected with 413 and never forwarded, not even as a prefix.
const proxyMaxBody = 1 << 20

const (
	proxyIDSegment  = "{id}"
	proxyRunSegment = "{run}"
)

var proxyRunID = regexp.MustCompile(`^[0-9]{8}T[0-9]{6}Z-[0-9a-f]{6}$`)

type proxyUpstream uint8

const (
	proxyToAPI proxyUpstream = iota
	proxyToRunner
)

type proxyParamKind uint8

const (
	proxyParamID proxyParamKind = iota
	proxyParamInt
	proxyParamText
)

type proxyParam struct {
	name     string
	kind     proxyParamKind
	max      int64 // proxyParamInt upper bound; 0 means the int64 range
	required bool
}

type proxyBody uint8

const (
	proxyNoBody proxyBody = iota
	proxyRawBody
	proxyExplainBody
	proxyRunBody
)

type proxyEndpoint struct {
	pattern     []string
	method      string
	upstream    proxyUpstream
	mode        bool // requires an operator-enabled X-DB-Mode; metadata routes never forward one
	query       []proxyParam
	body        proxyBody
	idempotency bool
	stream      bool
}

// proxyEndpoints is the complete browser-reachable surface of the gateway
// OpenAPI contract. Anything else is 404/405.
var proxyEndpoints = []proxyEndpoint{
	{pattern: []string{"api", "me"}, method: http.MethodGet},
	{pattern: []string{"api", "me", "servers"}, method: http.MethodGet, query: []proxyParam{
		{name: "after", kind: proxyParamID},
		{name: "limit", kind: proxyParamInt, max: 50},
	}},
	{pattern: []string{"api", "servers", proxyIDSegment, "channels"}, method: http.MethodGet, mode: true},
	{pattern: []string{"api", "servers", proxyIDSegment, "search"}, method: http.MethodGet, mode: true, query: []proxyParam{
		{name: "q", kind: proxyParamText, required: true},
		{name: "limit", kind: proxyParamInt, max: 25},
	}},
	{pattern: []string{"api", "servers", proxyIDSegment, "leaderboard"}, method: http.MethodGet, mode: true, query: []proxyParam{
		{name: "limit", kind: proxyParamInt, max: 100},
	}},
	{pattern: []string{"api", "servers", proxyIDSegment, "players", proxyIDSegment, "rank"}, method: http.MethodGet, mode: true},
	{pattern: []string{"api", "channels", proxyIDSegment, "messages"}, method: http.MethodGet, mode: true, query: []proxyParam{
		{name: "before", kind: proxyParamID},
		{name: "page", kind: proxyParamInt},
		{name: "limit", kind: proxyParamInt, max: 50},
	}},
	{pattern: []string{"api", "channels", proxyIDSegment, "messages"}, method: http.MethodPost, mode: true, body: proxyRawBody},
	{pattern: []string{"api", "channels", proxyIDSegment, "messages", "oldest"}, method: http.MethodGet, mode: true},
	{pattern: []string{"api", "matches"}, method: http.MethodPost, mode: true, body: proxyRawBody, idempotency: true},
	{pattern: []string{"api", "explain"}, method: http.MethodPost, mode: true, body: proxyExplainBody},
	{pattern: []string{"runner", "runs"}, method: http.MethodPost, upstream: proxyToRunner, body: proxyRunBody},
	{pattern: []string{"runner", "runs", proxyRunSegment}, method: http.MethodGet, upstream: proxyToRunner},
	{pattern: []string{"runner", "runs", proxyRunSegment, "stream"}, method: http.MethodGet, upstream: proxyToRunner, stream: true},
	{pattern: []string{"runner", "runs", proxyRunSegment, "cancel"}, method: http.MethodPost, upstream: proxyToRunner},
}

// proxyResponseHeaders is the complete set of upstream response headers the
// browser may see. Set-Cookie, Location, CORS, signing and hop-by-hop headers
// are therefore never forwarded.
var proxyResponseHeaders = []string{"Content-Type", "Server-Timing", "X-Query-Time-Ms", "Retry-After"}

var proxyRunPresets = []string{"mixed-traffic", "chat-flood", "thundering-herd", "match-burst"}

// demoRunPresets adds the /demo-only show run (loadtest/k6/chat-rush.js); the console cannot start it.
var demoRunPresets = append(slices.Clone(proxyRunPresets), "chat-rush")

type proxyError struct {
	status  int
	message string
	allow   string
}

func (e *proxyError) write(w http.ResponseWriter, r *http.Request) {
	if e.allow != "" {
		w.Header().Set("Allow", e.allow)
	}
	writeFailure(w, r, e.status, e.message)
}

func badProxyRequest(message string) *proxyError {
	return &proxyError{status: http.StatusBadRequest, message: message}
}

type proxy struct {
	api, runner         *url.URL
	apiPath, runnerPath string
	apiRT, runnerRT     http.RoundTripper
	runnerKey           []byte
	explainKey          []byte
	modes               map[string]bool
	timeout             time.Duration
	now                 func() time.Time
}

// newProxy forwards the fixed /api and /runner routes to operator-configured
// upstreams. The caller has already enforced Host, same-origin and the
// operator session, and binds r.Context to that session.
func newProxy(apiURL, runnerURL *url.URL, runnerKey, explainKey []byte, modes []string, timeout time.Duration) http.Handler {
	if apiURL == nil || runnerURL == nil || len(runnerKey) == 0 || len(explainKey) == 0 || timeout <= 0 {
		panic("gateway: proxy requires both upstreams, runner and explain keys and a positive timeout")
	}
	enabled := make(map[string]bool, len(modes))
	for _, m := range modes {
		if !configuredMode(m) || enabled[m] {
			panic("gateway: invalid configured API mode")
		}
		enabled[m] = true
	}
	// Signed runner requests never reuse a connection, so the transport cannot
	// silently replay one (with its nonce) after a keep-alive race.
	return &proxy{
		api:        apiURL,
		runner:     runnerURL,
		apiPath:    strings.TrimSuffix(apiURL.Path, "/"),
		runnerPath: strings.TrimSuffix(runnerURL.Path, "/"),
		apiRT:      newProxyTransport(timeout, true),
		runnerRT:   newProxyTransport(timeout, false),
		runnerKey:  slices.Clone(runnerKey),
		explainKey: slices.Clone(explainKey),
		modes:      enabled,
		timeout:    timeout,
		now:        time.Now,
	}
}

func newProxyTransport(timeout time.Duration, keepAlive bool) *http.Transport {
	return &http.Transport{
		Proxy:                  nil, // never honour HTTP(S)_PROXY: upstreams are fixed
		DialContext:            (&net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout:    timeout,
		ResponseHeaderTimeout:  timeout,
		DisableCompression:     true, // forward upstream bytes unchanged
		DisableKeepAlives:      !keepAlive,
		MaxIdleConnsPerHost:    16,
		IdleConnTimeout:        90 * time.Second,
		MaxResponseHeaderBytes: 64 << 10,
	}
}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ep, perr := proxyRoute(r)
	if perr == nil {
		perr = checkProxyQuery(r.URL.RawQuery, ep.query)
	}
	if perr != nil {
		perr.write(w, r)
		return
	}

	header := make(http.Header, 6)
	var mode string
	if ep.upstream == proxyToAPI {
		user, ok := proxySingleHeader(r, "X-User-Id")
		if !ok || !isProxyID(user) {
			badProxyRequest("X-User-Id must be one positive int64 decimal user ID.").write(w, r)
			return
		}
		header.Set("X-User-Id", user)
		if ep.mode {
			if mode, ok = proxySingleHeader(r, "X-DB-Mode"); !ok || !p.modes[mode] {
				badProxyRequest("X-DB-Mode must be one operator-enabled API mode.").write(w, r)
				return
			}
			header.Set("X-DB-Mode", mode)
		}
		if ep.idempotency {
			key, ok := proxySingleHeader(r, "Idempotency-Key")
			if !ok || !isProxyIdempotencyKey(key) {
				badProxyRequest("Idempotency-Key must be 1..255 printable ASCII characters.").write(w, r)
				return
			}
			header.Set("Idempotency-Key", key)
		}
	}

	var body []byte
	if ep.body == proxyNoBody {
		if r.ContentLength != 0 {
			badProxyRequest("This route accepts no request body.").write(w, r)
			return
		}
	} else {
		if body, perr = readProxyBody(r); perr != nil {
			perr.write(w, r)
			return
		}
		switch ep.body {
		case proxyRawBody, proxyExplainBody:
			if vs := r.Header.Values("Content-Type"); len(vs) > 1 {
				badProxyRequest("Only one Content-Type is allowed.").write(w, r)
				return
			} else if len(vs) == 1 {
				header.Set("Content-Type", vs[0])
			}
			if ep.body == proxyExplainBody {
				perr = p.checkExplain(body, mode)
			}
		case proxyRunBody:
			header.Set("Content-Type", "application/json")
			perr = p.checkRun(body, proxyRunPresets)
		}
		if perr != nil {
			perr.write(w, r)
			return
		}
	}

	prefix := len("/api")
	base, basePath, rt := p.api, p.apiPath, p.apiRT
	if ep.upstream == proxyToRunner {
		prefix = len("/runner")
		base, basePath, rt = p.runner, p.runnerPath, p.runnerRT
	}
	target := &url.URL{Scheme: base.Scheme, Host: base.Host, Path: basePath + r.URL.Path[prefix:], RawQuery: r.URL.RawQuery}
	if ep.upstream == proxyToRunner {
		sign(header, p.runnerKey, p.now(), ep.method, target.Path, body)
	} else if ep.body == proxyExplainBody {
		sign(header, p.explainKey, p.now(), ep.method, target.Path, body)
	}
	p.forward(w, r, ep, rt, target, header, body)
}

// sign adds the three-header protocol (loadtest/runner/auth.go; the API's
// POST /explain verifies the same format with its own key) over the exact bytes
// that are sent.
func sign(h http.Header, key []byte, now time.Time, method, path string, body []byte) {
	ts := strconv.FormatInt(now.Unix(), 10)
	var raw [16]byte
	_, _ = rand.Read(raw[:]) // crypto/rand.Read never fails; it crashes instead
	nonce := hex.EncodeToString(raw[:])
	m := hmac.New(sha256.New, key)
	m.Write([]byte(ts + "\n" + nonce + "\n" + method + "\n" + path + "\n"))
	m.Write(body)
	h.Set("X-Timestamp", ts)
	h.Set("X-Nonce", nonce)
	h.Set("X-Signature", "sha256="+hex.EncodeToString(m.Sum(nil)))
}

func (p *proxy) forward(w http.ResponseWriter, r *http.Request, ep *proxyEndpoint, rt http.RoundTripper, target *url.URL, header http.Header, body []byte) {
	ctx := r.Context()
	if !ep.stream {
		// SSE lives as long as the session-bound request; everything else is bounded.
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, p.timeout)
		defer cancel()
	}
	out := &http.Request{
		Method:     ep.method,
		URL:        target,
		Proto:      "HTTP/1.1",
		ProtoMajor: 1,
		ProtoMinor: 1,
		Header:     header,
		Host:       target.Host,
	}
	if ep.body != proxyNoBody {
		// Even an empty POST needs a non-replayable body: a nil body plus an
		// Idempotency-Key otherwise permits net/http to silently retry it.
		out.Body = io.NopCloser(bytes.NewReader(body))
		out.ContentLength = int64(len(body))
	}
	resp, err := rt.RoundTrip(out.WithContext(ctx))
	if err != nil {
		writeProxyUpstreamFailure(w, r, err)
		return
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode > 599 {
		writeFailure(w, r, http.StatusBadGateway, "Upstream returned an invalid response.")
		return
	}
	h := w.Header()
	for _, name := range proxyResponseHeaders {
		if vs := resp.Header.Values(name); len(vs) > 0 {
			h[name] = slices.Clone(vs)
		}
	}
	h.Set("Cache-Control", "no-store")
	w.WriteHeader(resp.StatusCode)
	if !ep.stream {
		if _, err := io.Copy(w, resp.Body); err != nil {
			panic(http.ErrAbortHandler) // never present a truncated body as complete
		}
		return
	}
	streamProxyBody(w, resp.Body)
}

// streamProxyBody flushes each upstream read so SSE frames reach the browser
// as they arrive. Cancelling the request context closes the upstream body.
func streamProxyBody(w http.ResponseWriter, body io.Reader) {
	rc := http.NewResponseController(w)
	if rc.Flush() != nil {
		panic(http.ErrAbortHandler)
	}
	buf := make([]byte, 4<<10)
	for {
		n, err := body.Read(buf)
		if n > 0 {
			if _, werr := w.Write(buf[:n]); werr != nil || rc.Flush() != nil {
				panic(http.ErrAbortHandler)
			}
		}
		if err == io.EOF {
			return
		}
		if err != nil {
			panic(http.ErrAbortHandler)
		}
	}
}

func writeProxyUpstreamFailure(w http.ResponseWriter, r *http.Request, err error) {
	var ne net.Error
	switch {
	case r.Context().Err() != nil:
		// The browser left or its operator session was revoked/expired.
		writeFailure(w, r, http.StatusUnauthorized, "Operator session ended.")
	case errors.Is(err, context.DeadlineExceeded) || errors.As(err, &ne) && ne.Timeout():
		writeFailure(w, r, http.StatusGatewayTimeout, "Upstream timed out.")
	default:
		writeFailure(w, r, http.StatusBadGateway, "Upstream unavailable.")
	}
}

func proxyRoute(r *http.Request) (*proxyEndpoint, *proxyError) {
	if r.URL.RawPath != "" || r.URL.Opaque != "" || !strings.HasPrefix(r.URL.Path, "/") {
		return nil, badProxyRequest("Invalid request path.")
	}
	segments := strings.Split(r.URL.Path[1:], "/")
	var allow []string
	for i := range proxyEndpoints {
		ep := &proxyEndpoints[i]
		if !ep.shapeMatches(segments) {
			continue
		}
		if ep.method != r.Method {
			allow = append(allow, ep.method)
			continue
		}
		for j, pattern := range ep.pattern {
			if pattern == proxyIDSegment && !isProxyID(segments[j]) {
				return nil, badProxyRequest("Route IDs must be positive int64 decimal strings.")
			}
			if pattern == proxyRunSegment && !proxyRunID.MatchString(segments[j]) {
				return nil, badProxyRequest("Invalid run ID.")
			}
		}
		return ep, nil
	}
	if allow == nil {
		return nil, &proxyError{status: http.StatusNotFound, message: "Route not found."}
	}
	return nil, &proxyError{status: http.StatusMethodNotAllowed, message: "Method not allowed.", allow: strings.Join(allow, ", ")}
}

func (ep *proxyEndpoint) shapeMatches(segments []string) bool {
	if len(segments) != len(ep.pattern) {
		return false
	}
	for i, pattern := range ep.pattern {
		if pattern != proxyIDSegment && pattern != proxyRunSegment && pattern != segments[i] {
			return false
		}
	}
	return true
}

// checkProxyQuery accepts only declared, non-repeated parameters in canonical
// form. The validated raw query is forwarded verbatim.
func checkProxyQuery(raw string, params []proxyParam) *proxyError {
	var seen uint8
	if raw != "" {
		for _, part := range strings.Split(raw, "&") {
			key, value, ok := strings.Cut(part, "=")
			i := slices.IndexFunc(params, func(p proxyParam) bool { return p.name == key })
			if !ok || i < 0 || strings.ContainsRune(part, ';') {
				return badProxyRequest("Unsupported query parameter.")
			}
			if seen&(1<<i) != 0 {
				return badProxyRequest("Duplicate query parameter.")
			}
			seen |= 1 << i
			if !params[i].valid(value) {
				return badProxyRequest("Invalid query parameter " + key + ".")
			}
		}
	}
	for i, p := range params {
		if p.required && seen&(1<<i) == 0 {
			return badProxyRequest("Missing query parameter " + p.name + ".")
		}
	}
	return nil
}

func (p proxyParam) valid(raw string) bool {
	switch p.kind {
	case proxyParamID:
		return isProxyID(raw)
	case proxyParamInt:
		n, ok := proxyPositiveDecimal(raw)
		return ok && (p.max == 0 || n <= p.max)
	default:
		text, err := url.QueryUnescape(raw)
		return err == nil && utf8.ValidString(text) && strings.TrimSpace(text) != ""
	}
}

// proxyPositiveDecimal parses a canonical (no sign, no leading zero) positive int64.
func proxyPositiveDecimal(s string) (int64, bool) {
	if len(s) == 0 || len(s) > 19 || s[0] < '1' || s[0] > '9' {
		return 0, false
	}
	for _, c := range []byte(s) {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	n, err := strconv.ParseInt(s, 10, 64)
	return n, err == nil
}

func isProxyID(s string) bool {
	_, ok := proxyPositiveDecimal(s)
	return ok
}

func isProxyIdempotencyKey(s string) bool {
	if len(s) == 0 || len(s) > 255 {
		return false
	}
	for _, c := range []byte(s) {
		if c < 0x20 || c > 0x7e {
			return false
		}
	}
	return true
}

func proxySingleHeader(r *http.Request, name string) (string, bool) {
	vs := r.Header.Values(name)
	if len(vs) != 1 {
		return "", false
	}
	return vs[0], true
}

// readProxyBody buffers at most 1 MiB so an oversized body is rejected before
// any byte reaches an upstream.
func readProxyBody(r *http.Request) ([]byte, *proxyError) {
	tooLarge := &proxyError{status: http.StatusRequestEntityTooLarge, message: "Request body exceeds 1 MiB."}
	if r.ContentLength > proxyMaxBody {
		return nil, tooLarge
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, proxyMaxBody+1))
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return nil, tooLarge
		}
		return nil, badProxyRequest("Unreadable request body.")
	}
	if len(body) > proxyMaxBody {
		return nil, tooLarge
	}
	return body, nil
}

// proxyCanonicalMode resolves the API aliases 1/2/3 to their step IDs.
func proxyCanonicalMode(mode string) string {
	switch mode {
	case "1":
		return "A0"
	case "2":
		return "A11"
	case "3":
		return "A13"
	}
	return mode
}

// checkExplain requires the body's explicit mode_or_step to be enabled and to
// select the same variant as X-DB-Mode. The API owns query/params validation.
func (p *proxy) checkExplain(body []byte, mode string) *proxyError {
	fields, ok := proxyStrictObject(body, "query_name", "params", "mode_or_step")
	if !ok {
		return badProxyRequest("Explain body must be exactly {query_name, params, mode_or_step}.")
	}
	name, ok := proxyJSONString(fields[0])
	if !ok || name == "" {
		return badProxyRequest("query_name must be a nonempty string.")
	}
	if fields[1][0] != '[' {
		return badProxyRequest("params must be an array.")
	}
	bodyMode, ok := proxyJSONString(fields[2])
	if !ok || !p.modes[bodyMode] || proxyCanonicalMode(bodyMode) != proxyCanonicalMode(mode) {
		return badProxyRequest("mode_or_step must be enabled and match X-DB-Mode.")
	}
	return nil
}

// checkRun admits only the given presets, an operator-enabled mode, the
// approved 1..1500 ladder and a positive Go duration. The original bytes are
// signed and forwarded; nothing is reserialized.
func (p *proxy) checkRun(body []byte, presets []string) *proxyError {
	fields, ok := proxyStrictObject(body, "preset", "mode_or_step", "rate_ladder", "duration")
	if !ok {
		return badProxyRequest("Run body must be exactly {preset, mode_or_step, rate_ladder, duration}.")
	}
	if preset, ok := proxyJSONString(fields[0]); !ok || !slices.Contains(presets, preset) {
		return badProxyRequest("Unknown preset.")
	}
	step, ok := proxyJSONString(fields[1])
	if mode, known := proxyRunnerMode(step); !ok || !known || !p.modes[mode] {
		return badProxyRequest("mode_or_step is not an operator-enabled mode.")
	}
	var ladder []json.RawMessage
	if fields[2][0] != '[' || json.Unmarshal(fields[2], &ladder) != nil || len(ladder) == 0 {
		return badProxyRequest("rate_ladder must be a nonempty integer array.")
	}
	for _, rung := range ladder {
		if n, ok := proxyPositiveDecimal(string(bytes.TrimSpace(rung))); !ok || n > 1500 {
			return badProxyRequest("rate_ladder values must be integers 1..1500.")
		}
	}
	duration, ok := proxyJSONString(fields[3])
	if d, err := time.ParseDuration(duration); !ok || err != nil || d <= 0 {
		return badProxyRequest("duration must be a positive Go duration.")
	}
	return nil
}

// proxyRunnerMode maps runner syntax (mode1/2/3 or a step ID) to the configured
// API mode it exercises.
func proxyRunnerMode(step string) (string, bool) {
	switch step {
	case "mode1":
		return "1", true
	case "mode2":
		return "2", true
	case "mode3":
		return "3", true
	}
	return step, strings.HasPrefix(step, "A") && configuredMode(step)
}

// proxyStrictObject parses one JSON object whose keys are exactly names, each
// present once, with no trailing data. Keys match case-sensitively, unlike
// encoding/json struct decoding.
func proxyStrictObject(body []byte, names ...string) ([]json.RawMessage, bool) {
	dec := json.NewDecoder(bytes.NewReader(body))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, false
	}
	fields := make([]json.RawMessage, len(names))
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return nil, false
		}
		key, _ := t.(string)
		i := slices.Index(names, key)
		if i < 0 || fields[i] != nil {
			return nil, false
		}
		if err := dec.Decode(&fields[i]); err != nil || len(fields[i]) == 0 {
			return nil, false
		}
	}
	if t, err := dec.Token(); err != nil || t != json.Delim('}') {
		return nil, false
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, false
	}
	for _, f := range fields {
		if f == nil {
			return nil, false
		}
	}
	return fields, true
}

func proxyJSONString(raw json.RawMessage) (string, bool) {
	var s string
	if raw[0] != '"' || json.Unmarshal(raw, &s) != nil {
		return "", false
	}
	return s, true
}
