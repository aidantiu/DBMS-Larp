package middleware

import (
	"fmt"
	"net/http"
	"time"
)

// ServerTiming writes Server-Timing and X-Query-Time-Ms before the handler's
// status line is flushed (step 7): headers set after WriteHeader would be dropped.
func ServerTiming(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tw := &timingWriter{ResponseWriter: w, start: time.Now(), timing: timingFromContext(r.Context())}
		next.ServeHTTP(tw, r)
		if !tw.wrote {
			tw.flushHeaders()
		}
	})
}

type timingWriter struct {
	http.ResponseWriter
	start  time.Time
	timing *Timing
	wrote  bool
}

func (t *timingWriter) flushHeaders() {
	totalMs := float64(time.Since(t.start).Microseconds()) / 1000
	t.Header().Set("Server-Timing",
		fmt.Sprintf("db;dur=%.1f, redis;dur=%.1f, queue;dur=%.1f, total;dur=%.1f",
			t.timing.DBMs, t.timing.RedisMs, t.timing.QueueMs, totalMs))
	t.Header().Set("X-Query-Time-Ms", fmt.Sprintf("%.1f", t.timing.DBMs))
	t.wrote = true
}

func (t *timingWriter) WriteHeader(code int) {
	if !t.wrote {
		t.flushHeaders()
	}
	t.ResponseWriter.WriteHeader(code)
}

func (t *timingWriter) Write(b []byte) (int, error) {
	if !t.wrote {
		t.WriteHeader(http.StatusOK)
	}
	return t.ResponseWriter.Write(b)
}
