package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
)

// demoRequests are the only runner bodies the /demo page can start (#58, #64):
// Before (A0), each ablation step, After (A11). They mirror
// web/src/features/demo/presets.ts: the browser names a mode, the gateway
// builds and signs the body, so a click can start nothing else.
var demoRequests = func() map[string][]byte {
	const low, high = "[25,50,100,200]", "[100,200,400,600,800,1000]"
	body := func(step, ladder string) []byte {
		return []byte(`{"preset":"mixed-traffic","mode_or_step":"` + step + `","rate_ladder":` + ladder + `,"duration":"30s"}`)
	}
	m := map[string][]byte{
		"1": body("mode1", low), "2": body("mode2", high),
		// Show run: messages per second into the watched channel, on the After schema.
		"rush": []byte(`{"preset":"chat-rush","mode_or_step":"mode2","rate_ladder":[50,100,200],"duration":"30s"}`),
	}
	for _, s := range []string{"A1", "A1b", "A2", "A3"} {
		m[s] = body(s, low)
	}
	for _, s := range []string{"A4", "A5", "A6", "A7", "A8", "A8b", "A10"} {
		m[s] = body(s, high)
	}
	return m
}()

// demoMaxBody bounds the browser's {"mode":"1"} (and the empty cancel body).
const demoMaxBody = 1 << 10

var (
	demoRun    = proxyEndpoint{method: http.MethodGet, upstream: proxyToRunner}
	demoStream = proxyEndpoint{method: http.MethodGet, upstream: proxyToRunner, stream: true}
	demoStart  = proxyEndpoint{method: http.MethodPost, upstream: proxyToRunner, body: proxyRunBody}
	demoCancel = proxyEndpoint{method: http.MethodPost, upstream: proxyToRunner, body: proxyRawBody}
)

// serveDemo is the /demo-runner/* surface the Vite dev server also serves
// (web/server/demoRunner.ts), minus the Host A database switch: the gateway
// runs on Host A and cannot restore its own database. The caller has already
// enforced Host, the site PIN and a same-origin browser request.
//
//	GET  /demo-runner/config
//	POST /demo-runner/runs              {"mode":"1"|"2"|"A1".."A10"|"rush"}
//	GET  /demo-runner/switch            404: the switch is off here
//	GET  /demo-runner/runs/{run}
//	GET  /demo-runner/runs/{run}/stream (SSE)
//	POST /demo-runner/runs/{run}/cancel
func (p *proxy) serveDemo(w http.ResponseWriter, r *http.Request) {
	if r.URL.RawQuery != "" {
		badProxyRequest("Demo routes accept no query parameters.").write(w, r)
		return
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/demo-runner/"), "/")
	switch {
	case len(parts) == 1 && parts[0] == "config":
		if !demoMethod(w, r, http.MethodGet) {
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		_, _ = w.Write([]byte(`{"runner_configured":true,"db_switch":false}`))
	case len(parts) == 1 && parts[0] == "switch":
		writeFailure(w, r, http.StatusNotFound, "The Host A database switch is off on this site.")
	case len(parts) == 1 && parts[0] == "runs":
		if !demoMethod(w, r, http.MethodPost) {
			return
		}
		raw, perr := readDemoBody(r)
		if perr != nil {
			perr.write(w, r)
			return
		}
		var req struct {
			Mode string `json:"mode"`
		}
		if json.Unmarshal(raw, &req) != nil {
			badProxyRequest(`Send {"mode":"1"} or {"mode":"2"}.`).write(w, r)
			return
		}
		body, known := demoRequests[req.Mode]
		if !known {
			badProxyRequest(`mode must be "1", "2", "rush" or an ablation step such as "A4".`).write(w, r)
			return
		}
		if perr := p.checkRun(body, demoRunPresets); perr != nil {
			perr.write(w, r)
			return
		}
		header := http.Header{"Content-Type": {"application/json"}}
		p.toRunner(w, r, &demoStart, "/runs", header, body)
	case len(parts) >= 2 && len(parts) <= 3 && parts[0] == "runs" && proxyRunID.MatchString(parts[1]):
		path := "/runs/" + parts[1]
		switch {
		case len(parts) == 2:
			if demoMethod(w, r, http.MethodGet) {
				p.toRunner(w, r, &demoRun, path, http.Header{}, nil)
			}
		case parts[2] == "stream":
			if demoMethod(w, r, http.MethodGet) {
				p.toRunner(w, r, &demoStream, path+"/stream", http.Header{}, nil)
			}
		case parts[2] == "cancel":
			if !demoMethod(w, r, http.MethodPost) {
				return
			}
			// The page posts "{}"; the runner's cancel takes no body.
			if _, perr := readDemoBody(r); perr != nil {
				perr.write(w, r)
				return
			}
			p.toRunner(w, r, &demoCancel, path+"/cancel", http.Header{}, []byte{})
		default:
			writeFailure(w, r, http.StatusNotFound, "Unknown demo route.")
		}
	default:
		writeFailure(w, r, http.StatusNotFound, "Unknown demo route.")
	}
}

func (p *proxy) toRunner(w http.ResponseWriter, r *http.Request, ep *proxyEndpoint, path string, header http.Header, body []byte) {
	target := &url.URL{Scheme: p.runner.Scheme, Host: p.runner.Host, Path: p.runnerPath + path}
	sign(header, p.runnerKey, p.now(), ep.method, target.Path, body)
	p.forward(w, r, ep, p.runnerRT, target, header, body)
}

func demoMethod(w http.ResponseWriter, r *http.Request, method string) bool {
	if r.Method == method {
		return true
	}
	(&proxyError{status: http.StatusMethodNotAllowed, message: "Unsupported demo method.", allow: method}).write(w, r)
	return false
}

func readDemoBody(r *http.Request) ([]byte, *proxyError) {
	if r.ContentLength > demoMaxBody {
		return nil, &proxyError{status: http.StatusRequestEntityTooLarge, message: "Demo request body too large."}
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, demoMaxBody+1))
	if err != nil {
		return nil, badProxyRequest("Could not read the request body.")
	}
	if len(body) > demoMaxBody {
		return nil, &proxyError{status: http.StatusRequestEntityTooLarge, message: "Demo request body too large."}
	}
	return body, nil
}
