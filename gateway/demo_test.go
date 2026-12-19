package main

import (
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestDemoStartSendsOnlyTheFixedPresetSigned(t *testing.T) {
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, runner.url, runner.url, time.Second)
	for _, step := range []string{"A1", "A1b", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A8b", "A10"} {
		p.modes[step] = true // the site enables every demo step via GATEWAY_API_MODES
	}
	for mode, want := range demoRequests {
		w := serveProxy(http.HandlerFunc(p.serveDemo), proxyRequest(http.MethodPost, "/demo-runner/runs",
			[]byte(`{"mode":"`+mode+`"}`), "Content-Type", "application/json"))
		if w.Code != http.StatusOK {
			t.Fatalf("mode %s: status %d %s", mode, w.Code, w.Body)
		}
		hits := runner.snapshot()
		hit := hits[len(hits)-1]
		if hit.method != http.MethodPost || hit.path != "/runs" || string(hit.body) != string(want) {
			t.Fatalf("mode %s: runner got %s %s %s", mode, hit.method, hit.path, hit.body)
		}
		checkProxySignature(t, hit, proxyTestKey, http.MethodPost, "/runs")
	}
}

func TestDemoStartRefusesAStepTheOperatorDidNotEnable(t *testing.T) {
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, runner.url, runner.url, time.Second) // A4 is not in proxyTestModes
	w := serveProxy(http.HandlerFunc(p.serveDemo), proxyRequest(http.MethodPost, "/demo-runner/runs",
		[]byte(`{"mode":"A4"}`), "Content-Type", "application/json"))
	if w.Code != http.StatusBadRequest || len(runner.snapshot()) != 0 {
		t.Fatalf("status %d, runner hits %d", w.Code, len(runner.snapshot()))
	}
}

func TestDemoStartRejectsAnythingButAMode(t *testing.T) {
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, runner.url, runner.url, time.Second)
	for _, body := range []string{`{"mode":"3"}`, `{"mode":"A0"}`, `{"mode":"A9"}`, `not json`, `{"preset":"chat-flood","mode_or_step":"mode2","rate_ladder":[1500],"duration":"1h"}`} {
		w := serveProxy(http.HandlerFunc(p.serveDemo), proxyRequest(http.MethodPost, "/demo-runner/runs", []byte(body)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", body, w.Code)
		}
	}
	if big := strings.Repeat("x", demoMaxBody+1); serveProxy(http.HandlerFunc(p.serveDemo),
		proxyRequest(http.MethodPost, "/demo-runner/runs", []byte(big))).Code != http.StatusRequestEntityTooLarge {
		t.Error("oversized body not rejected with 413")
	}
	if n := len(runner.snapshot()); n != 0 {
		t.Fatalf("runner saw %d requests for rejected bodies", n)
	}
}

func TestDemoRunRoutesForwardToRunner(t *testing.T) {
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, runner.url, runner.url, time.Second)
	cases := []struct{ method, path, upstream string }{
		{http.MethodGet, "/demo-runner/runs/" + proxyTestRun, "/runs/" + proxyTestRun},
		{http.MethodPost, "/demo-runner/runs/" + proxyTestRun + "/cancel", "/runs/" + proxyTestRun + "/cancel"},
	}
	for _, c := range cases {
		var body []byte
		if c.method == http.MethodPost {
			body = []byte(`{}`) // what the page sends
		}
		if w := serveProxy(http.HandlerFunc(p.serveDemo), proxyRequest(c.method, c.path, body)); w.Code != http.StatusOK {
			t.Fatalf("%s %s: status %d %s", c.method, c.path, w.Code, w.Body)
		}
		hits := runner.snapshot()
		hit := hits[len(hits)-1]
		if hit.method != c.method || hit.path != c.upstream || len(hit.body) != 0 {
			t.Fatalf("%s %s: runner got %s %s body %q", c.method, c.path, hit.method, hit.path, hit.body)
		}
		checkProxySignature(t, hit, proxyTestKey, c.method, c.upstream)
	}
}

func TestDemoRejectsUnknownRoutesAndMethods(t *testing.T) {
	runner := newProxyTestServer(t, nil)
	p := newTestProxy(t, runner.url, runner.url, time.Second)
	cases := []struct {
		method, path string
		want         int
	}{
		{http.MethodGet, "/demo-runner/switch", http.StatusNotFound},
		{http.MethodGet, "/demo-runner/runs/not-a-run-id", http.StatusNotFound},
		{http.MethodGet, "/demo-runner/runs/" + proxyTestRun + "/other", http.StatusNotFound},
		{http.MethodGet, "/demo-runner/runs", http.StatusMethodNotAllowed},
		{http.MethodPost, "/demo-runner/runs/" + proxyTestRun, http.StatusMethodNotAllowed},
		{http.MethodGet, "/demo-runner/runs/" + proxyTestRun + "/cancel", http.StatusMethodNotAllowed},
		{http.MethodGet, "/demo-runner/config?x=1", http.StatusBadRequest},
	}
	for _, c := range cases {
		if w := serveProxy(http.HandlerFunc(p.serveDemo), proxyRequest(c.method, c.path, nil)); w.Code != c.want {
			t.Errorf("%s %s: status %d, want %d", c.method, c.path, w.Code, c.want)
		}
	}
	if n := len(runner.snapshot()); n != 0 {
		t.Fatalf("runner saw %d requests", n)
	}
}
