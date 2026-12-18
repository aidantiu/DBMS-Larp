package middleware

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Hand-written Prometheus text format, so the API needs no client library. Buckets sit exactly
// on the SLO thresholds (p95 200 ms, p99 400 ms, ADR-0030) and resolve Mode 1's multi-second tail.
var buckets = []float64{.001, .0025, .005, .01, .025, .05, .075, .1, .15, .2, .25, .4, .5, 1, 2.5, 5, 10, 30, 60}

type series struct {
	counts []uint64 // per bucket, non-cumulative; the last slot is +Inf
	sum    float64
	count  uint64
}

// Label names match the "DBMS / Host A" Grafana dashboard (platform-gitops): route, mode
// (1/2/3 for the named modes, "ablation" for other steps), step (A0..A13) and status.
// status is empty (and not exported) for histograms without it.
type labels struct{ route, mode, step, status string }

// modeOf names the mode a physical step belongs to: Mode 1 = A0, Mode 2 = A11, Mode 3 = A13.
func modeOf(step string) string {
	switch step {
	case "A0":
		return "1"
	case "A11":
		return "2"
	case "A13":
		return "3"
	}
	return "ablation"
}

type histogram struct {
	name, help string
	series     map[labels]*series
}

var (
	metricsMu sync.Mutex
	// http_request_duration_seconds is the server-side series the gate reads (job "dbms-api"
	// on Host B, loadtest/run-step.sh): p95 and RPS by route.
	requestDuration = &histogram{
		name:   "http_request_duration_seconds",
		help:   "Server-side request duration, including the Mode 1 queue wait.",
		series: map[labels]*series{},
	}
	// db_query_duration_seconds is the database time of one request: the same value the
	// response reports in X-Query-Time-Ms and Server-Timing db. Requests without database
	// work are not observed.
	dbDuration = &histogram{
		name:   "db_query_duration_seconds",
		help:   "Database time per request (X-Query-Time-Ms), including connection setup and every statement.",
		series: map[labels]*series{},
	}
)

func (h *histogram) observe(l labels, secs float64) {
	i := sort.SearchFloat64s(buckets, secs) // first bucket with upper bound >= secs
	s := h.series[l]
	if s == nil {
		s = &series{counts: make([]uint64, len(buckets)+1)}
		h.series[l] = s
	}
	s.counts[i]++
	s.sum += secs
	s.count++
}

func (h *histogram) write(b *strings.Builder) {
	fmt.Fprintf(b, "# HELP %s %s\n# TYPE %s histogram\n", h.name, h.help, h.name)
	keys := make([]labels, 0, len(h.series))
	for k := range h.series {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, c := keys[i], keys[j]
		if a.route != c.route {
			return a.route < c.route
		}
		if a.mode != c.mode {
			return a.mode < c.mode
		}
		if a.step != c.step {
			return a.step < c.step
		}
		return a.status < c.status
	})
	for _, k := range keys {
		s := h.series[k]
		lbl := fmt.Sprintf(`route=%q,mode=%q,step=%q`, k.route, k.mode, k.step)
		if k.status != "" {
			lbl += fmt.Sprintf(`,status=%q`, k.status)
		}
		var cum uint64
		for i, ub := range buckets {
			cum += s.counts[i]
			fmt.Fprintf(b, "%s_bucket{%s,le=\"%s\"} %d\n", h.name, lbl, strconv.FormatFloat(ub, 'g', -1, 64), cum)
		}
		fmt.Fprintf(b, "%s_bucket{%s,le=\"+Inf\"} %d\n", h.name, lbl, s.count)
		fmt.Fprintf(b, "%s_sum{%s} %g\n", h.name, lbl, s.sum)
		fmt.Fprintf(b, "%s_count{%s} %d\n", h.name, lbl, s.count)
	}
}

// Metrics records http_request_duration_seconds and db_query_duration_seconds. It sits before
// Mode1Semaphore so A0 includes the queue wait, and labels by the matched ServeMux pattern,
// which the inner mux sets on this same *http.Request, so IDs never become label values.
func Metrics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		elapsed := time.Since(start).Seconds()
		route := r.Pattern
		if route == "" {
			route = "unmatched"
		}
		step := ModeFromContext(r.Context())
		mode := modeOf(step)
		dbMs := timingFromContext(r.Context()).DBMs
		metricsMu.Lock()
		requestDuration.observe(labels{route, mode, step, strconv.Itoa(sw.status)}, elapsed)
		if dbMs > 0 {
			dbDuration.observe(labels{route: route, mode: mode, step: step}, dbMs/1000)
		}
		metricsMu.Unlock()
	})
}

// MetricsHandler serves both histograms in the Prometheus text exposition format.
func MetricsHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b strings.Builder
		metricsMu.Lock()
		requestDuration.write(&b)
		dbDuration.write(&b)
		metricsMu.Unlock()
		w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
		_, _ = w.Write([]byte(b.String()))
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
	wrote  bool
}

func (s *statusWriter) WriteHeader(code int) {
	if !s.wrote {
		s.status, s.wrote = code, true
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusWriter) Write(b []byte) (int, error) {
	s.wrote = true
	return s.ResponseWriter.Write(b)
}

// Unwrap lets http.ResponseController reach the underlying writer (flush, deadlines).
func (s *statusWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }
