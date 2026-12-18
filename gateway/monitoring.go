package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
)

// Read-only /monitoring routes for the /admin/metrics dashboards (api/frontend-gateway.openapi.yaml,
// tag Monitoring). The browser names a registry query; the PromQL is built here from the same
// dashboards.json the frontend renders, so this is never an open Prometheus proxy. The upstream
// address and any Grafana Viewer token come only from operator configuration.

const (
	monitoringAll              = "$__all"
	monitoringQueryPath        = "/monitoring/query"
	monitoringLabelsPrefix     = "/monitoring/labels/"
	monitoringMaxRangeSeconds  = 7 * 24 * 3600
	monitoringMaxPoints        = 11_000 // Prometheus' own per-series limit for query_range
	monitoringMaxValues        = 100
	monitoringMaxValueLength   = 200 // UTF-16 code units, as the browser counts them
	monitoringMaxResponseBytes = 64 << 20
)

type monitoringVariable struct {
	labelName string
	match     string
}

type monitoringTarget struct {
	expr    string
	instant bool
}

type monitoringDashboard struct {
	variables map[string]monitoringVariable
	// Query panels only; rows have no targets and are not addressable.
	panels map[int]map[string]monitoringTarget
}

// monitoringCall is one fixed Prometheus HTTP API request built from a validated browser request.
type monitoringCall struct {
	method string
	path   []string
	params url.Values
}

type monitoringRejection struct {
	status  int
	message string
}

type monitoring struct {
	dashboards       map[string]monitoringDashboard
	upstream         *url.URL
	authorization    string
	timeout          time.Duration
	maxResponseBytes int64
	client           *http.Client
}

// newMonitoring loads the dashboard registry and returns the /monitoring/* handler. A nil
// upstream keeps request validation but answers 503, so a missing configuration is visible.
func newMonitoring(registryPath string, upstream *url.URL, bearerToken string, timeout time.Duration) (http.Handler, error) {
	if timeout <= 0 {
		return nil, errors.New("monitoring: timeout must be positive")
	}
	dashboards, err := loadMonitoringRegistry(registryPath)
	if err != nil {
		return nil, err
	}
	m := &monitoring{dashboards: dashboards, timeout: timeout, maxResponseBytes: monitoringMaxResponseBytes}
	if upstream == nil {
		return m, nil
	}
	// Messages never include the URL: it may carry credentials.
	if upstream.Scheme != "http" && upstream.Scheme != "https" {
		return nil, errors.New("monitoring: upstream must be an http or https URL")
	}
	if upstream.Host == "" || upstream.Opaque != "" {
		return nil, errors.New("monitoring: upstream URL has no host")
	}
	if upstream.RawQuery != "" || upstream.ForceQuery || upstream.Fragment != "" {
		return nil, errors.New("monitoring: upstream URL must not have a query or fragment")
	}
	if bearerToken != "" {
		for i := range len(bearerToken) {
			if bearerToken[i] < 0x21 || bearerToken[i] > 0x7e {
				return nil, errors.New("monitoring: bearer token must be printable ASCII without spaces")
			}
		}
		m.authorization = "Bearer " + bearerToken
	}
	copied := *upstream
	m.upstream = &copied
	m.client = &http.Client{
		Transport: &http.Transport{
			Proxy:                  nil, // the configured upstream only, never an environment proxy
			DialContext:            (&net.Dialer{Timeout: timeout, KeepAlive: 30 * time.Second}).DialContext,
			ForceAttemptHTTP2:      true,
			MaxIdleConns:           16,
			IdleConnTimeout:        90 * time.Second,
			TLSHandshakeTimeout:    10 * time.Second,
			MaxResponseHeaderBytes: 1 << 20,
		},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return m, nil
}

// The fields the gateway needs from web/src/features/monitoring/dashboards.json; the rest is UI.
type monitoringRegistryFile []struct {
	UID       string `json:"uid"`
	Variables []struct {
		Name      string `json:"name"`
		LabelName string `json:"labelName"`
		Match     string `json:"match"`
	} `json:"variables"`
	Panels []struct {
		ID      *int   `json:"id"`
		Type    string `json:"type"`
		Repeat  string `json:"repeat"`
		Targets []struct {
			RefID   string `json:"refId"`
			Expr    string `json:"expr"`
			Instant bool   `json:"instant"`
		} `json:"targets"`
	} `json:"panels"`
}

func loadMonitoringRegistry(path string) (map[string]monitoringDashboard, error) {
	data, err := os.ReadFile(path) // #nosec G304 -- operator-configured registry path (GATEWAY_MONITORING_REGISTRY)
	if err != nil {
		return nil, fmt.Errorf("monitoring registry: %w", err)
	}
	var file monitoringRegistryFile
	if err := json.Unmarshal(data, &file); err != nil {
		return nil, fmt.Errorf("monitoring registry %s: %w", path, err)
	}
	if len(file) == 0 {
		return nil, fmt.Errorf("monitoring registry %s: no dashboards", path)
	}
	dashboards := make(map[string]monitoringDashboard, len(file))
	for _, entry := range file {
		fail := func(format string, args ...any) error {
			return fmt.Errorf("monitoring registry %s, dashboard %q: %s", path, entry.UID, fmt.Sprintf(format, args...))
		}
		if entry.UID == "" {
			return nil, fmt.Errorf("monitoring registry %s: dashboard without uid", path)
		}
		if _, ok := dashboards[entry.UID]; ok {
			return nil, fail("duplicate uid")
		}
		dashboard := monitoringDashboard{
			variables: make(map[string]monitoringVariable, len(entry.Variables)),
			panels:    make(map[int]map[string]monitoringTarget, len(entry.Panels)),
		}
		for _, variable := range entry.Variables {
			if !monitoringIsName(variable.Name) {
				return nil, fail("variable name %q is not [A-Za-z_][A-Za-z0-9_]*", variable.Name)
			}
			if _, ok := dashboard.variables[variable.Name]; ok {
				return nil, fail("duplicate variable %q", variable.Name)
			}
			if !monitoringIsName(variable.LabelName) {
				return nil, fail("variable %q: labelName %q is not a Prometheus label name", variable.Name, variable.LabelName)
			}
			if strings.TrimSpace(variable.Match) == "" {
				return nil, fail("variable %q has no match selector", variable.Name)
			}
			dashboard.variables[variable.Name] = monitoringVariable{labelName: variable.LabelName, match: variable.Match}
		}
		// One value per variable proves every reference sits in a label matcher.
		probe := make(map[string][]string, len(dashboard.variables))
		for name := range dashboard.variables {
			probe[name] = []string{"x"}
		}
		seenPanels := make(map[int]bool, len(entry.Panels))
		for _, panel := range entry.Panels {
			if panel.ID == nil {
				return nil, fail("panel without id")
			}
			id := *panel.ID
			if seenPanels[id] {
				return nil, fail("duplicate panel id %d", id)
			}
			seenPanels[id] = true
			switch panel.Type {
			case "row":
				if len(panel.Targets) != 0 {
					return nil, fail("row panel %d has targets", id)
				}
				continue
			case "timeseries", "stat", "table":
			default:
				return nil, fail("panel %d has unknown type %q", id, panel.Type)
			}
			if panel.Repeat != "" {
				if _, ok := dashboard.variables[panel.Repeat]; !ok {
					return nil, fail("panel %d repeats unknown variable %q", id, panel.Repeat)
				}
			}
			if len(panel.Targets) == 0 {
				return nil, fail("panel %d has no targets", id)
			}
			targets := make(map[string]monitoringTarget, len(panel.Targets))
			for _, target := range panel.Targets {
				if len(target.RefID) != 1 || target.RefID[0] < 'A' || target.RefID[0] > 'Z' {
					return nil, fail("panel %d: refId %q is not one capital letter", id, target.RefID)
				}
				if _, ok := targets[target.RefID]; ok {
					return nil, fail("panel %d: duplicate refId %q", id, target.RefID)
				}
				if strings.TrimSpace(target.Expr) == "" {
					return nil, fail("panel %d target %s has no expr", id, target.RefID)
				}
				if _, rejected := monitoringInterpolate(target.Expr, dashboard.variables, probe); rejected != nil {
					return nil, fail("panel %d target %s: %s", id, target.RefID, rejected.message)
				}
				targets[target.RefID] = monitoringTarget{expr: target.Expr, instant: target.Instant}
			}
			dashboard.panels[id] = targets
		}
		dashboards[entry.UID] = dashboard
	}
	return dashboards, nil
}

func monitoringIsName(name string) bool {
	if name == "" || (name[0] >= '0' && name[0] <= '9') {
		return false
	}
	for i := range len(name) {
		if !monitoringIsWordByte(name[i]) {
			return false
		}
	}
	return true
}

// JavaScript's \w without the u flag.
func monitoringIsWordByte(c byte) bool {
	return c == '_' || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}

func monitoringIsAll(values []string) bool {
	if len(values) == 0 {
		return true
	}
	for _, value := range values {
		if value == monitoringAll {
			return true
		}
	}
	return false
}

var (
	monitoringRegexEscaper  = strings.NewReplacer(`\`, `\\`, `^`, `\^`, `$`, `\$`, `.`, `\.`, `*`, `\*`, `+`, `\+`, `?`, `\?`, `(`, `\(`, `)`, `\)`, `[`, `\[`, `]`, `\]`, `{`, `\{`, `}`, `\}`, `|`, `\|`)
	monitoringStringEscaper = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", `\n`)
)

// monitoringInterpolate expands $name exactly as interpolate() in dashboards.ts does, in one pass
// so substituted values are never expanded again: inside a regex matcher (=~", !~") values are
// regex-escaped, joined as an alternation and string-escaped, All is .*; inside an exact matcher
// (=", !=") exactly one value is allowed and only string-escaped. Unknown $words stay as written.
func monitoringInterpolate(expr string, variables map[string]monitoringVariable, values map[string][]string) (string, *monitoringRejection) {
	var out strings.Builder
	last := 0
	for i := 0; i < len(expr); i++ {
		if expr[i] != '$' {
			continue
		}
		end := i + 1
		for end < len(expr) && monitoringIsWordByte(expr[end]) {
			end++
		}
		if end == i+1 {
			continue
		}
		name := expr[i+1 : end]
		if _, ok := variables[name]; !ok {
			i = end - 1
			continue
		}
		selected := values[name]
		before := expr[:i]
		var replacement string
		switch {
		case strings.HasSuffix(before, `=~"`) || strings.HasSuffix(before, `!~"`):
			if monitoringIsAll(selected) {
				replacement = ".*"
				break
			}
			escaped := make([]string, len(selected))
			for k, value := range selected {
				escaped[k] = monitoringRegexEscaper.Replace(value)
			}
			joined := escaped[0]
			if len(escaped) > 1 {
				joined = "(" + strings.Join(escaped, "|") + ")"
			}
			replacement = monitoringStringEscaper.Replace(joined)
		case strings.HasSuffix(before, `="`):
			if monitoringIsAll(selected) || len(selected) != 1 {
				return "", &monitoringRejection{http.StatusBadRequest, "$" + name + " needs exactly one value here."}
			}
			replacement = monitoringStringEscaper.Replace(selected[0])
		default:
			return "", &monitoringRejection{http.StatusBadRequest, "$" + name + " is only allowed inside a label matcher."}
		}
		out.WriteString(expr[last:i])
		out.WriteString(replacement)
		last = end
		i = end - 1
	}
	out.WriteString(expr[last:])
	return out.String(), nil
}

func (m *monitoring) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeFailure(w, r, http.StatusMethodNotAllowed, "Monitoring routes are read-only.")
		return
	}
	call, rejected := m.resolve(r)
	if rejected != nil {
		writeFailure(w, r, rejected.status, rejected.message)
		return
	}
	if m.upstream == nil {
		writeFailure(w, r, http.StatusServiceUnavailable,
			"Monitoring is not configured on this gateway: the operator must configure a Prometheus or Grafana upstream and restart it.")
		return
	}
	m.forward(w, r, call)
}

func monitoringReject(status int, message string) (monitoringCall, *monitoringRejection) {
	return monitoringCall{}, &monitoringRejection{status, message}
}

// resolve validates a browser request and maps it to one fixed Prometheus API call.
func (m *monitoring) resolve(r *http.Request) (monitoringCall, *monitoringRejection) {
	labels := false
	var variableName string
	switch {
	case r.URL.Path == monitoringQueryPath:
	case strings.HasPrefix(r.URL.Path, monitoringLabelsPrefix):
		labels = true
		variableName = strings.TrimPrefix(r.URL.Path, monitoringLabelsPrefix)
		if !monitoringIsName(variableName) {
			return monitoringReject(http.StatusNotFound, "Unknown monitoring route.")
		}
	default:
		return monitoringReject(http.StatusNotFound, "Unknown monitoring route.")
	}

	params, err := url.ParseQuery(r.URL.RawQuery)
	if err != nil {
		return monitoringReject(http.StatusBadRequest, "Malformed query string.")
	}
	single := make(map[string]string, 6)
	values := map[string][]string{}
	for key, list := range params {
		switch {
		case !labels && strings.HasPrefix(key, "var-"):
			if len(list) > monitoringMaxValues {
				return monitoringReject(http.StatusBadRequest, fmt.Sprintf("At most %d values per variable.", monitoringMaxValues))
			}
			for _, value := range list {
				if !monitoringValidValue(value) {
					return monitoringReject(http.StatusBadRequest,
						fmt.Sprintf("Variable values must be 1 to %d characters without control characters.", monitoringMaxValueLength))
				}
			}
			values[strings.TrimPrefix(key, "var-")] = list
		case key == "dashboard" || key == "start" || key == "end" || (!labels && (key == "panel" || key == "ref" || key == "step")):
			if len(list) != 1 {
				return monitoringReject(http.StatusBadRequest, key+" must be given exactly once.")
			}
			single[key] = list[0]
		default:
			return monitoringReject(http.StatusBadRequest, "Unsupported monitoring query parameter.")
		}
	}

	dashboard, ok := m.dashboards[single["dashboard"]]
	if !ok {
		return monitoringReject(http.StatusNotFound, "Unknown dashboard.")
	}
	for name := range values {
		if _, ok := dashboard.variables[name]; !ok {
			return monitoringReject(http.StatusBadRequest, "Unknown dashboard variable.")
		}
	}
	start, startOK := monitoringSeconds(single, "start")
	end, endOK := monitoringSeconds(single, "end")
	if !startOK || !endOK || start <= 0 || end <= start {
		return monitoringReject(http.StatusBadRequest, "start and end must be unix seconds with end after start.")
	}
	if end-start > monitoringMaxRangeSeconds {
		return monitoringReject(http.StatusBadRequest, "The time range is limited to 7 days.")
	}

	if labels {
		variable, ok := dashboard.variables[variableName]
		if !ok {
			return monitoringReject(http.StatusNotFound, "Unknown dashboard variable.")
		}
		return monitoringCall{
			method: http.MethodGet,
			path:   []string{"api", "v1", "label", variable.labelName, "values"},
			params: url.Values{"match[]": {variable.match}, "start": {monitoringFormat(start)}, "end": {monitoringFormat(end)}},
		}, nil
	}

	panelID, err := strconv.Atoi(single["panel"])
	targets, ok := dashboard.panels[panelID]
	if err != nil || !ok {
		return monitoringReject(http.StatusBadRequest, "Unknown panel.")
	}
	target, ok := targets[single["ref"]]
	if !ok {
		return monitoringReject(http.StatusBadRequest, "Unknown query.")
	}
	step, stepOK := monitoringSeconds(single, "step")
	if !stepOK || step < 1 {
		return monitoringReject(http.StatusBadRequest, "step must be at least 1 second.")
	}
	expr, rejected := monitoringInterpolate(target.expr, dashboard.variables, values)
	if rejected != nil {
		return monitoringCall{}, rejected
	}
	if target.instant {
		return monitoringCall{
			method: http.MethodPost,
			path:   []string{"api", "v1", "query"},
			params: url.Values{"query": {expr}, "time": {monitoringFormat(end)}},
		}, nil
	}
	if (end-start)/step > monitoringMaxPoints {
		return monitoringReject(http.StatusBadRequest, "Too many points: raise step or shorten the range.")
	}
	return monitoringCall{
		method: http.MethodPost,
		path:   []string{"api", "v1", "query_range"},
		params: url.Values{"query": {expr}, "start": {monitoringFormat(start)}, "end": {monitoringFormat(end)}, "step": {monitoringFormat(step)}},
	}, nil
}

func monitoringValidValue(value string) bool {
	if value == "" || !utf8.ValidString(value) {
		return false
	}
	length := 0
	for _, c := range value {
		if unicode.IsControl(c) {
			return false
		}
		length += utf16.RuneLen(c)
	}
	return length <= monitoringMaxValueLength
}

func monitoringSeconds(single map[string]string, key string) (float64, bool) {
	raw, ok := single[key]
	if !ok {
		return 0, false
	}
	value, err := strconv.ParseFloat(raw, 64)
	return value, err == nil && !math.IsNaN(value) && !math.IsInf(value, 0)
}

func monitoringFormat(value float64) string {
	return strconv.FormatFloat(value, 'f', -1, 64)
}

// forward makes the one upstream call and passes Prometheus' own JSON answer and status through.
// Upstream headers are never copied, and failures never name the upstream or its credentials.
func (m *monitoring) forward(w http.ResponseWriter, r *http.Request, call monitoringCall) {
	ctx, cancel := context.WithTimeout(r.Context(), m.timeout)
	defer cancel()
	target := m.upstream.JoinPath(call.path...) // #nosec G125 -- path segments come from the fixed route table, not the request
	var body io.Reader
	encoded := call.params.Encode()
	if call.method == http.MethodPost {
		// A form body: multi-value regex selections can exceed URL limits.
		body = strings.NewReader(encoded)
	} else {
		target.RawQuery = encoded
	}
	req, err := http.NewRequestWithContext(ctx, call.method, target.String(), body)
	if err != nil {
		writeFailure(w, r, http.StatusBadGateway, "Prometheus is unreachable.")
		return
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "dbms-larp-operator-gateway")
	if call.method == http.MethodPost {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	}
	if m.authorization != "" {
		req.Header.Set("Authorization", m.authorization)
	}
	resp, err := m.client.Do(req)
	if err != nil {
		m.upstreamFailed(ctx, w, r)
		return
	}
	defer func() { _ = resp.Body.Close() }()
	switch {
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		writeFailure(w, r, http.StatusBadGateway, fmt.Sprintf("The monitoring upstream rejected the gateway's credentials (%d).", resp.StatusCode))
		return
	case resp.StatusCode >= 300 && resp.StatusCode < 400:
		writeFailure(w, r, http.StatusBadGateway, "The monitoring upstream answered with a redirect, which the gateway does not follow.")
		return
	}
	payload, err := io.ReadAll(io.LimitReader(resp.Body, m.maxResponseBytes+1))
	if err != nil {
		m.upstreamFailed(ctx, w, r)
		return
	}
	if int64(len(payload)) > m.maxResponseBytes {
		writeFailure(w, r, http.StatusBadGateway,
			fmt.Sprintf("Prometheus' answer exceeds the gateway's %d MiB limit: shorten the range or select fewer values.", m.maxResponseBytes>>20))
		return
	}
	var envelope struct {
		Status string `json:"status"`
	}
	if json.Unmarshal(payload, &envelope) != nil || (envelope.Status != "success" && envelope.Status != "error") {
		writeFailure(w, r, http.StatusBadGateway, fmt.Sprintf("The monitoring upstream answered %d without a Prometheus API response.", resp.StatusCode))
		return
	}
	header := w.Header()
	header.Set("Content-Type", "application/json; charset=utf-8")
	header.Set("Cache-Control", "no-store")
	header.Set("Content-Length", strconv.Itoa(len(payload)))
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(payload)
}

func (m *monitoring) upstreamFailed(ctx context.Context, w http.ResponseWriter, r *http.Request) {
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		writeFailure(w, r, http.StatusGatewayTimeout, "Prometheus did not answer in time.")
		return
	}
	writeFailure(w, r, http.StatusBadGateway, "Prometheus is unreachable.")
}
