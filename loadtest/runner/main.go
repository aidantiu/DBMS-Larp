package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/hmac"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
)

const presetRe = regexp.MustCompile(`^[a-z0-9-]+$`)
var modeRe = regexp.MustCompile(`^(mode[123]|A[0-9]+b?)$`)

type server struct {
	cfg           config
	ctx           context.Context
	now           func() time.Time
	mu            sync.Mutex
	runs          map[string]*run
	active        string
	wg            sync.WaitGroup
}

func newServer(ctx context.Context, cfg config) *server {
	return &server{
		cfg:         cfg,
		ctx:         ctx,
		now:         time.Now,
		runs:        map[string]*run{},
	}
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /runs", s.auth(s.create))
	mux.HandleFunc("GET /runs/{id}", s.auth(s.get))
	mux.HandleFunc("GET /runs/{id}/stream", s.auth(s.stream))
	return mux
}

func (s *server) auth(h func(http.ResponseWriter, *http.Request, []byte)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, ok := authenticate(s.cfg.key, s.now(), r)
		if !ok {
			writeJSON(w, 401, map[string]string{"error": "unauthorized"})
			return
		}
		h(w, r, body)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write response: %v", err)
	}
}

// authenticate verifies the request and returns its body. The body is
// restored so it is not consumed twice. It also checks replay protection:
// signatures seen within the last 10 minutes are rejected.
func authenticate(key []byte, now time.Time, r *http.Request) ([]byte, bool) {
	ts := r.Header.Get("X-Timestamp")
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil {
		return nil, false
	}
	d := now.Sub(time.Unix(sec, 0))
	if d < 0 {
		d = -d
	}
	if d > maxSkew {
		return nil, false
	}

	bodyBytes, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, false
	}
	got := strings.TrimSpace(r.Header.Get("X-Signature"))

	replayMu.Lock()
	defer replayMu.Unlock()
	// Check if we've seen this (timestamp, signature) pair within the retention window.
	keyStr := ts + "|" + got
	if expireAt, alreadySeen := replayEntries[keyStr]; alreadySeen && time.Now().Before(expireAt) {
		return nil, false // replay attack detected
	}

	want := sign(key, ts, r.Method, r.URL.Path, bodyBytes)
	if !hmac.Equal([]byte(got), []byte(want)) {
		return nil, false
	}

	// Record this signature for replay protection (10-min retention).
	replayMu.Lock()
	replayEntries[keyStr] = time.Now().Add(replayRetent)
	// Evict old entries to keep map bounded.
	if len(replayEntries) > 5000 {
		nowCheck := time.Now()
		for k, v := range replayEntries {
			if nowCheck.After(v) {
				delete(replayEntries, k)
			}
		}
	}
	replayMu.Unlock()

	return bodyBytes, true
}

func (s *server) validate(req *runRequest) error {
	if !presetRe.MatchString(req.Preset) {
		return fmt.Errorf("invalid preset")
	}
	if _, err := os.Stat(s.script(req.Preset)); err != nil {
		return fmt.Errorf("unknown preset")
	}
	if !modeRe.MatchString(req.ModeOrStep) {
		return fmt.Errorf("invalid mode_or_step")
	}
	if len(req.RateLadder) == 0 {
		return fmt.Errorf("rate_ladder must not be empty")
	}
	for _, v := range req.RateLadder {
		if v < 1 || v > 5000 {
			return fmt.Errorf("rate_ladder values must be 1..5000")
		}
	}
	if d, err := time.ParseDuration(req.Duration); err != nil || d <= 0 {
		return fmt.Errorf("invalid duration")
	}
	return nil
}

func (s *server) script(preset string) string {
	return filepath.Join(s.cfg.scriptsDir, preset+".js")
}

func newRunID(t time.Time) string {
	b := make([]byte, 3)
	rand.Read(b)
	return t.UTC().Format("20060102T150405Z") + "-" + hex.EncodeToString(b)
}

func (s *server) create(w http.ResponseWriter, r *http.Request, body []byte) {
	var req runRequest
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		writeJSON(w, 400, map[string]string{"error": "invalid JSON body"})
		return
	}
	if err := s.validate(&req); err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Lock()
	if s.active != "" {
		s.mu.Unlock()
		writeJSON(w, 409, map[string]string{"error": "a run is already active", "id": s.active})
		return
	}
	now := time.Now().UTC()
	id := newRunID(now)
	run := &run{
		rec:  runRecord{ID: id, Status: "running", StartedAt: now, Request: req, Summary: json.RawMessage("null")},
		subs: map[chan event]struct{}{},
		done: make(chan struct{}),
	}
	s.runs[id] = run
	s.active = id
	s.wg.Add(1)
	s.mu.Unlock()
	go s.execute(s.ctx, run, s.script(req.Preset))
	writeJSON(w, 201, map[string]string{"id": id})
}

func (s *server) lookup(w http.ResponseWriter, r *http.Request) *run {
	s.mu.Lock()
	run := s.runs[r.PathValue("id")]
	s.mu.Unlock()
	if run == nil {
		writeJSON(w, 404, map[string]string{"error": "not found"})
	}
	return run
}

func (s *server) get(w http.ResponseWriter, r *http.Request, _ []byte) {
	if run := s.lookup(w, r); run != nil {
		writeJSON(w, 200, run.snapshot())
	}
}

func (s *server) stream(w http.ResponseWriter, r *http.Request, _ []byte) {
	run := s.lookup(w, r)
	if run == nil {
		return
	}
	fl, ok := w.(http.Flusher)
	if !ok {
		writeJSON(w, 500, map[string]string{"error": "streaming unsupported"})
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(200)
	fl.Flush()
	sendDone := func() {
		b, _ := json.Marshal(run.snapshot().Summary)
		_, _ = fmt.Fprintf(w, "event: done\ndata: %s\n\n", b)
		fl.Flush()
	}
	ch, live := run.subscribe()
	if !live {
		sendDone()
		return
	}
	defer run.unsubscribe(ch)
	for {
		select {
		case e, open := <-ch:
			if !open {
				sendDone()
				return
			}
			b, _ := json.Marshal(e)
			if _, err := fmt.Fprintf(w, "data: %s\n\n", b); err != nil {
				return
			}
			fl.Flush()
		case <-r.Context().Done():
			return
		}
	}
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	key := os.Getenv("K6_RUNNER_HMAC_KEY")
	if key == "" {
		log.Fatal("K6_RUNNER_HMAC_KEY is required")
	}
	cfg := config{
		key:        []byte(key),
		k6Bin:      env("K6_BIN", "k6"),
		target:     env("TARGET_URL", "http://host-a:8080"),
		scriptsDir: env("K6_SCRIPTS_DIR", "../k6"),
		resultsDir: env("RESULTS_DIR", "../../results"),
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	s := newServer(ctx, cfg)
	srv := &http.Server{Addr: env("RUNNER_ADDR", ":7070"), Handler: s.handler(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		// k6 is killed via ctx; wait for it, then stop the server.
		s.wg.Wait()
		sc, c := context.WithTimeout(context.Background(), 5*time.Second)
		defer c()
		if err := srv.Shutdown(sc); err != nil {
			log.Printf("shutdown: %v", err)
		}
	}()
	log.Printf("k6 runner listening on %s", srv.Addr)
	if err := srv.ListenAndServe(); err != http.ErrServerClosed {
		log.Fatal(err)
	}
}
