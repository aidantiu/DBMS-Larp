package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"sync"
	"syscall"
	"time"
)

var (
	presetRe = regexp.MustCompile(`^[a-z0-9-]+$`)
	modeRe   = regexp.MustCompile(`^(mode[123]|A[0-9]+b?)$`)
)

// k6StopGrace is how long k6 gets after SIGINT (cancel or shutdown) before it is killed.
const k6StopGrace = 10 * time.Second

type server struct {
	cfg    config
	ctx    context.Context
	now    func() time.Time
	mu     sync.Mutex
	runs   map[string]*run
	active string
	wg     sync.WaitGroup
	nonces *nonceCache
}

func newServer(ctx context.Context, cfg config) *server {
	return &server{cfg: cfg, ctx: ctx, now: time.Now, runs: map[string]*run{}, nonces: newNonceCache(defaultNonces)}
}

func (s *server) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /runs", s.auth(s.create))
	mux.HandleFunc("GET /runs/{id}", s.auth(s.get))
	mux.HandleFunc("GET /runs/{id}/stream", s.auth(s.stream))
	mux.HandleFunc("POST /runs/{id}/cancel", s.auth(s.cancel))
	return mux
}

func (s *server) auth(h func(http.ResponseWriter, *http.Request, []byte)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, res := s.authenticate(r)
		switch res {
		case authOK:
			h(w, r, body)
		case authTooLarge:
			writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "request body too large"})
		case authBusy:
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "nonce cache full"})
		default:
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "unauthorized"})
		}
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write response: %v", err)
	}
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
	ctx, stop := context.WithCancel(s.ctx)
	run := &run{
		rec:  runRecord{ID: id, Status: "running", StartedAt: now, Request: req, Summary: json.RawMessage("null")},
		subs: map[chan event]struct{}{},
		done: make(chan struct{}),
		stop: stop,
	}
	s.runs[id] = run
	s.active = id
	s.wg.Add(1)
	s.mu.Unlock()
	go s.execute(ctx, run, s.script(req.Preset))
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

// cancel interrupts an active run's k6; the run ends with status cancelled and its result file
// is still written. 202 returns the record as it is now; 409 if the run already finished.
func (s *server) cancel(w http.ResponseWriter, r *http.Request, _ []byte) {
	run := s.lookup(w, r)
	if run == nil {
		return
	}
	if !run.requestCancel() {
		writeJSON(w, 409, map[string]string{"error": "run is not active", "status": run.snapshot().Status})
		return
	}
	writeJSON(w, 202, run.snapshot())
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
	if v := env("RUNNER_NONCE_CACHE_MAX", ""); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			log.Fatal("RUNNER_NONCE_CACHE_MAX must be a positive integer")
		}
		s.nonces = newNonceCache(n)
	}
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
