package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var baseTime = time.Unix(1_800_000_000, 0)

// fakeClock is a settable clock safe for concurrent use.
type fakeClock struct{ ns atomic.Int64 }

func newFakeClock(t time.Time) *fakeClock {
	c := &fakeClock{}
	c.ns.Store(t.UnixNano())
	return c
}

func (c *fakeClock) now() time.Time          { return time.Unix(0, c.ns.Load()) }
func (c *fakeClock) advance(d time.Duration) { c.ns.Add(int64(d)) }

var testKey = []byte("test-key")

const fakeK6 = `#!/bin/sh
for a in "$@"; do
  case "$a" in
    json=*) out="${a#json=}" ;;
    --summary-export=*) sum="${a#--summary-export=}" ;;
  esac
done
echo "$@" > "$FAKE_ARGS"
# In the background so SIGINT (cancel) ends the shell at once instead of after the sleep.
sleep "${FAKE_DELAY:-1}" & wait $!
p() { echo "{\"type\":\"Point\",\"metric\":\"$1\",\"data\":{\"time\":\"2026-01-01T00:00:0$2Z\",\"value\":$3,\"tags\":{}}}" >> "$out"; }
for s in 1 2 3; do
  p http_reqs $s 1; p http_reqs $s 1
  p http_req_duration $s 10; p http_req_duration $s 50
  p http_req_failed $s 0; p http_req_failed $s 1
done
echo '{"metrics":{"http_reqs":{"count":6}}}' > "$sum"
sleep "${FAKE_TAIL:-0}"
exit "${FAKE_EXIT:-0}"
`

type fixture struct {
	srv     *httptest.Server
	results string
	args    string
	s       *server
	clock   *fakeClock
	seq     atomic.Uint64
}

// nonce returns a fresh, well-formed nonce.
func (e *fixture) nonce() string { return fmt.Sprintf("%032x", e.seq.Add(1)) }

func setup(t *testing.T) *fixture {
	t.Helper()
	dir := t.TempDir()
	scripts := filepath.Join(dir, "k6")
	mustMkdir(t, scripts)
	mustWrite(t, filepath.Join(scripts, "smoke.js"), []byte("//"), 0o644)
	bin := filepath.Join(dir, "fake-k6")
	mustWrite(t, bin, []byte(fakeK6), 0o755)
	e := &fixture{results: filepath.Join(dir, "results"), args: filepath.Join(dir, "args")}
	t.Setenv("FAKE_ARGS", e.args)
	ctx, cancel := context.WithCancel(context.Background())
	s := newServer(ctx, config{key: testKey, k6Bin: bin, target: "http://t:1", scriptsDir: scripts, resultsDir: e.results})
	e.s, e.clock = s, newFakeClock(baseTime)
	s.now = e.clock.now
	e.srv = httptest.NewServer(s.handler())
	t.Cleanup(func() { cancel(); s.wg.Wait(); e.srv.Close() })
	return e
}

func (e *fixture) do(t *testing.T, method, path, body string, mut func(ts *string, sig *string)) *http.Response {
	t.Helper()
	ts := strconv.FormatInt(e.clock.now().Unix(), 10)
	nonce := e.nonce()
	sig := ""
	if mut != nil {
		mut(&ts, &sig)
	}
	if sig == "" {
		sig = sign(testKey, ts, nonce, method, path, []byte(body))
	}
	return e.send(t, method, path, body, map[string]string{"X-Timestamp": ts, "X-Nonce": nonce, "X-Signature": sig})
}

// send issues a request with exactly the given headers.
func (e *fixture) send(t *testing.T, method, path, body string, hdr map[string]string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest(method, e.srv.URL+path, strings.NewReader(body))
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

const goodBody = `{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[100,200],"duration":"60s"}`

func (e *fixture) start(t *testing.T, body string) string {
	t.Helper()
	resp := e.do(t, "POST", "/runs", body, nil)
	defer closeBody(resp)
	if resp.StatusCode != 201 {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("status %d %s", resp.StatusCode, b)
	}
	var out struct{ ID string }
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		t.Fatal(err)
	}
	return out.ID
}

func mustMkdir(t *testing.T, dir string) {
	t.Helper()
	if err := os.Mkdir(dir, 0o750); err != nil {
		t.Fatal(err)
	}
}

func mustWrite(t *testing.T, path string, b []byte, perm os.FileMode) {
	t.Helper()
	if err := os.WriteFile(path, b, perm); err != nil {
		t.Fatal(err)
	}
}

func closeBody(resp *http.Response) { _ = resp.Body.Close() }

func (e *fixture) waitDone(t *testing.T, id string) runRecord {
	t.Helper()
	for i := 0; i < 100; i++ {
		resp := e.do(t, "GET", "/runs/"+id, "", nil)
		var rec runRecord
		err := json.NewDecoder(resp.Body).Decode(&rec)
		closeBody(resp)
		if err != nil {
			t.Fatal(err)
		}
		if rec.Status != "running" {
			return rec
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("run did not finish")
	return runRecord{}
}

func TestAuthRejected(t *testing.T) {
	e := setup(t)
	for name, mut := range map[string]func(*string, *string){
		"bad signature":   func(_, sig *string) { *sig = "sha256=deadbeef" },
		"stale timestamp": func(ts, _ *string) { *ts = strconv.FormatInt(e.clock.now().Unix()-301, 10) },
		"future":          func(ts, _ *string) { *ts = strconv.FormatInt(e.clock.now().Unix()+301, 10) },
		"garbage ts":      func(ts, _ *string) { *ts = "abc" },
	} {
		resp := e.do(t, "POST", "/runs", goodBody, mut)
		closeBody(resp)
		if resp.StatusCode != 401 {
			t.Errorf("%s: got %d", name, resp.StatusCode)
		}
	}
	// signature bound to the body
	ts := strconv.FormatInt(e.clock.now().Unix(), 10)
	n := e.nonce()
	resp := e.send(t, "POST", "/runs", goodBody, map[string]string{
		"X-Timestamp": ts, "X-Nonce": n, "X-Signature": sign(testKey, ts, n, "POST", "/runs", []byte("{}")),
	})
	closeBody(resp)
	if resp.StatusCode != 401 {
		t.Errorf("tampered body: got %d", resp.StatusCode)
	}
}

func TestInvalidBody(t *testing.T) {
	e := setup(t)
	for _, b := range []string{
		`not json`,
		`{"preset":"../x","mode_or_step":"mode1","rate_ladder":[1],"duration":"1s"}`,
		`{"preset":"missing","mode_or_step":"mode1","rate_ladder":[1],"duration":"1s"}`,
		`{"preset":"smoke","mode_or_step":"mode4","rate_ladder":[1],"duration":"1s"}`,
		`{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[],"duration":"1s"}`,
		`{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[5001],"duration":"1s"}`,
		`{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[0],"duration":"1s"}`,
		`{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[1],"duration":"soon"}`,
	} {
		resp := e.do(t, "POST", "/runs", b, nil)
		closeBody(resp)
		if resp.StatusCode != 400 {
			t.Errorf("%s: got %d", b, resp.StatusCode)
		}
	}
	for _, m := range []string{"A1", "A12b", "mode3"} {
		if !modeRe.MatchString(m) {
			t.Errorf("%s should be valid", m)
		}
	}
}

func TestConflictWhileRunning(t *testing.T) {
	e := setup(t)
	id := e.start(t, goodBody)
	resp := e.do(t, "POST", "/runs", goodBody, nil)
	closeBody(resp)
	if resp.StatusCode != 409 {
		t.Fatalf("got %d", resp.StatusCode)
	}
	e.waitDone(t, id)
	e.start(t, goodBody) // free again
}

func TestStreamAndResults(t *testing.T) {
	e := setup(t)
	id := e.start(t, goodBody)
	resp := e.do(t, "GET", "/runs/"+id+"/stream", "", nil)
	defer closeBody(resp)
	var events []event
	sawDone := false
	sc := bufio.NewScanner(resp.Body)
	next := ""
	for sc.Scan() {
		line := sc.Text()
		switch {
		case line == "event: done":
			next = "done"
		case strings.HasPrefix(line, "data: "):
			if next == "done" {
				sawDone = true
				if !strings.Contains(line, `"count":6`) {
					t.Errorf("done summary: %s", line)
				}
				continue
			}
			var ev event
			if err := json.Unmarshal([]byte(line[6:]), &ev); err != nil {
				t.Fatal(err)
			}
			events = append(events, ev)
		}
	}
	if !sawDone {
		t.Fatal("no done event")
	}
	if len(events) != 3 {
		t.Fatalf("events: %+v", events)
	}
	for i, ev := range events {
		if ev.RPS != 2 || ev.P95MS != 50 || ev.ErrorRate != 0.5 {
			t.Errorf("event %d: %+v", i, ev)
		}
		if i > 0 && ev.T != events[i-1].T+1 {
			t.Errorf("not per-second: %+v", events)
		}
	}

	rec := e.waitDone(t, id)
	if rec.Status != "passed" || rec.FinishedAt == nil {
		t.Fatalf("%+v", rec)
	}
	b, err := os.ReadFile(filepath.Join(e.results, "mode1", id+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved runRecord
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.ID != id || !strings.Contains(strings.Join(strings.Fields(string(saved.Summary)), ""), `"count":6`) {
		t.Errorf("saved: %s", b)
	}
	args, _ := os.ReadFile(e.args)
	for _, want := range []string{"run --quiet", "BASE_URL=http://t:1", "MODE_OR_STEP=mode1", "RATE_LADDER=100,200", "STAGE_DURATION=60s", "smoke.js"} {
		if !strings.Contains(string(args), want) {
			t.Errorf("k6 args missing %q: %s", want, args)
		}
	}

	// after finish: done immediately
	resp2 := e.do(t, "GET", "/runs/"+id+"/stream", "", nil)
	defer closeBody(resp2)
	all, _ := io.ReadAll(resp2.Body)
	if !strings.HasPrefix(string(all), "event: done") {
		t.Errorf("late stream: %s", all)
	}
}

func TestCancelStopsRun(t *testing.T) {
	e := setup(t)
	t.Setenv("FAKE_DELAY", "30")
	id := e.start(t, goodBody)
	resp := e.do(t, "POST", "/runs/"+id+"/cancel", "", nil)
	closeBody(resp)
	if resp.StatusCode != 202 {
		t.Fatalf("cancel: got %d", resp.StatusCode)
	}
	rec := e.waitDone(t, id)
	if rec.Status != "cancelled" || rec.FinishedAt == nil {
		t.Fatalf("%+v", rec)
	}
	if _, err := os.Stat(filepath.Join(e.results, "mode1", id+".json")); err != nil {
		t.Errorf("result file: %v", err)
	}
	resp = e.do(t, "POST", "/runs/"+id+"/cancel", "", nil)
	closeBody(resp)
	if resp.StatusCode != 409 {
		t.Errorf("second cancel: got %d", resp.StatusCode)
	}
	resp = e.do(t, "POST", "/runs/missing/cancel", "", nil)
	closeBody(resp)
	if resp.StatusCode != 404 {
		t.Errorf("unknown run: got %d", resp.StatusCode)
	}
	t.Setenv("FAKE_DELAY", "0")
	e.waitDone(t, e.start(t, goodBody)) // the slot is free again
}

func TestFailedOnThresholdExit(t *testing.T) {
	e := setup(t)
	t.Setenv("FAKE_EXIT", "99")
	rec := e.waitDone(t, e.start(t, goodBody))
	if rec.Status != "failed" {
		t.Errorf("status %q", rec.Status)
	}
	t.Setenv("FAKE_EXIT", "1")
	rec = e.waitDone(t, e.start(t, goodBody))
	if rec.Status != "error" {
		t.Errorf("status %q", rec.Status)
	}
}

func TestShutdownKillsK6(t *testing.T) {
	dir := t.TempDir()
	scripts := filepath.Join(dir, "k6")
	mustMkdir(t, scripts)
	mustWrite(t, filepath.Join(scripts, "smoke.js"), nil, 0o644)
	bin := filepath.Join(dir, "k6")
	mustWrite(t, bin+"bin", []byte("#!/bin/sh\nexec sleep 30\n"), 0o755)
	ctx, cancel := context.WithCancel(context.Background())
	s := newServer(ctx, config{key: testKey, k6Bin: bin + "bin", scriptsDir: scripts, resultsDir: filepath.Join(dir, "r")})
	srv := httptest.NewServer(s.handler())
	defer srv.Close()
	e := &fixture{srv: srv, s: s, clock: newFakeClock(baseTime)}
	s.now = e.clock.now
	id := e.start(t, goodBody)
	cancel()
	done := make(chan struct{})
	go func() { s.wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("k6 not killed")
	}
	if rec := s.runs[id].snapshot(); rec.Status != "error" {
		t.Errorf("status %q", rec.Status)
	}
}
