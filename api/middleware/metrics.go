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

// http_request_duration_seconds is the server-side series the gate reads (job "dbms-api" on
// Host B, loadtest/run-step.sh): p95 and RPS by route. Hand-written Prometheus text format,
// so the API needs no client library. Buckets resolve the 100 ms gate (ADR-0025) and
// Mode 1's multi-second tail.
var buckets = []float64{.001, .0025, .005, .01, .025, .05, .075, .1, .15, .25, .5, 1, 2.5, 5, 10, 30}

type series struct {
	counts []uint64 // per bucket, non-cumulative; the last slot is +Inf
	sum    float64
	count  uint64
}

// Label names match the "DBMS / Host A" Grafana dashboard (platform-gitops): route, mode
// (1/2/3 for the named modes, "ablation" for other steps), step (A0..A13) and status.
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

var (
	metricsMu sync.Mutex
	metrics   = map[labels]*series{}
)

func observe(l labels, secs float64) {
	i := sort.SearchFloat64s(buckets, secs) // first bucket with upper bound >= secs
	metricsMu.Lock()
	s := metrics[l]
	if s == nil {
		s = &series{counts: make([]uint64, len(buckets)+1)}
		metrics[l] = s
	}
	s.counts[i]++
	s.sum += secs
	s.count++
	metricsMu.Unlock()
}

// Metrics records http_request_duration_seconds. It sits before Mode1Semaphore so A0 includes
// the queue wait, and labels by the matched ServeMux pattern, which the inner mux sets on this
// same *http.Request, so IDs never become label values.
func Metrics(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		route := r.Pattern
		if route == "" {
			route = "unmatched"
		}
		step := ModeFromContext(r.Context())
		observe(labels{route, modeOf(step), step, strconv.Itoa(sw.status)}, time.Since(start).Seconds())
	})
}

// MetricsHandler serves the histogram in the Prometheus text exposition format.
func MetricsHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b strings.Builder
		b.WriteString("# HELP http_request_duration_seconds Server-side request duration, including the Mode 1 queue wait.\n")
		b.WriteString("# TYPE http_request_duration_seconds histogram\n")
		metricsMu.Lock()
		keys := make([]labels, 0, len(metrics))
		for k := range metrics {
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
			s := metrics[k]
			lbl := fmt.Sprintf(`route=%q,mode=%q,step=%q,status=%q`, k.route, k.mode, k.step, k.status)
			var cum uint64
			for i, ub := range buckets {
				cum += s.counts[i]
				fmt.Fprintf(&b, "http_request_duration_seconds_bucket{%s,le=\"%s\"} %d\n", lbl, strconv.FormatFloat(ub, 'g', -1, 64), cum)
			}
			fmt.Fprintf(&b, "http_request_duration_seconds_bucket{%s,le=\"+Inf\"} %d\n", lbl, s.count)
			fmt.Fprintf(&b, "http_request_duration_seconds_sum{%s} %g\n", lbl, s.sum)
			fmt.Fprintf(&b, "http_request_duration_seconds_count{%s} %d\n", lbl, s.count)
		}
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
