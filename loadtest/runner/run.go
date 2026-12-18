package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type runRequest struct {
	Preset     string `json:"preset"`
	ModeOrStep string `json:"mode_or_step"`
	RateLadder []int  `json:"rate_ladder"`
	Duration   string `json:"duration"`
}

type runRecord struct {
	ID         string          `json:"id"`
	Status     string          `json:"status"`
	StartedAt  time.Time       `json:"started_at"`
	FinishedAt *time.Time      `json:"finished_at"`
	Request    runRequest      `json:"request"`
	Summary    json.RawMessage `json:"summary"`
}

type run struct {
	mu   sync.Mutex
	rec  runRecord
	subs map[chan event]struct{}
	done chan struct{}
	// stop ends k6 early; cancelled records that an operator asked for it (not a shutdown).
	stop      context.CancelFunc
	cancelled bool
}

// requestCancel marks a running run cancelled and interrupts k6; false if it already finished.
func (r *run) requestCancel() bool {
	r.mu.Lock()
	running := r.rec.Status == "running"
	if running {
		r.cancelled = true
	}
	r.mu.Unlock()
	if running {
		r.stop()
	}
	return running
}

func (r *run) snapshot() runRecord {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.rec
}

// subscribe returns a channel of live events; ok=false if the run already finished.
func (r *run) subscribe() (ch chan event, ok bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.rec.Status != "running" {
		return nil, false
	}
	ch = make(chan event, 256)
	r.subs[ch] = struct{}{}
	return ch, true
}

func (r *run) unsubscribe(ch chan event) {
	r.mu.Lock()
	delete(r.subs, ch)
	r.mu.Unlock()
}

func (r *run) publish(e event) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for ch := range r.subs {
		select {
		case ch <- e:
		default:
		}
	}
}

type config struct {
	key        []byte
	k6Bin      string
	target     string
	scriptsDir string
	resultsDir string
}

// execute runs k6 to completion and records the outcome.
func (s *server) execute(ctx context.Context, r *run, script string) {
	defer s.wg.Done()
	defer r.stop()
	req := r.rec.Request
	tmp, err := os.MkdirTemp("", "k6run-")
	status := "error"
	summary := json.RawMessage("{}")
	if err == nil {
		defer func() { _ = os.RemoveAll(tmp) }()
		out := filepath.Join(tmp, "out.json")
		sum := filepath.Join(tmp, "summary.json")
		ladder := make([]string, len(req.RateLadder))
		for i, v := range req.RateLadder {
			ladder[i] = strconv.Itoa(v)
		}
		// k6Bin and script come from operator config; preset/mode are regex-validated in validate().
		cmd := exec.CommandContext(ctx, s.cfg.k6Bin, "run", "--quiet", // #nosec G204
			"--out", "json="+out, "--summary-export="+sum,
			"-e", "BASE_URL="+s.cfg.target,
			"-e", "MODE_OR_STEP="+req.ModeOrStep,
			"-e", "RATE_LADDER="+strings.Join(ladder, ","),
			"-e", "STAGE_DURATION="+req.Duration,
			script)
		// SIGINT lets k6 stop its scenarios and still write the summary; SIGKILL only if it hangs.
		cmd.Cancel = func() error { return cmd.Process.Signal(os.Interrupt) }
		cmd.WaitDelay = k6StopGrace
		stop := make(chan struct{})
		fin := make(chan struct{})
		go func() {
			tail(out, stop, newAggregator(r.publish))
			close(fin)
		}()
		runErr := cmd.Run()
		close(stop)
		<-fin
		var ee *exec.ExitError
		switch {
		case runErr == nil:
			status = "passed"
		case errors.As(runErr, &ee) && ee.ExitCode() == 99:
			status = "failed"
		}
		if b, e := os.ReadFile(sum); e == nil && json.Valid(b) { // #nosec G304 -- sum is inside our own MkdirTemp dir
			summary = b
		}
	}

	now := time.Now().UTC()
	r.mu.Lock()
	if r.cancelled {
		status = "cancelled"
	}
	r.rec.Status = status
	r.rec.FinishedAt = &now
	r.rec.Summary = summary
	rec := r.rec
	r.mu.Unlock()

	if b, e := json.MarshalIndent(rec, "", "  "); e == nil {
		dir := filepath.Join(s.cfg.resultsDir, req.ModeOrStep)
		if os.MkdirAll(dir, 0o750) == nil {
			_ = os.WriteFile(filepath.Join(dir, rec.ID+".json"), b, 0o600)
		}
	}

	s.mu.Lock()
	if s.active == r.rec.ID {
		s.active = ""
	}
	s.mu.Unlock()

	r.mu.Lock()
	for ch := range r.subs {
		close(ch)
	}
	r.subs = map[chan event]struct{}{}
	r.mu.Unlock()
	close(r.done)
}
