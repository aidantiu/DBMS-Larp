package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The gate groups by route, so the label must be the mux pattern (never a raw ID) even when
// the request reaches the app through the production chain behind a catch-all root mux.
func TestMetricsLabelsByPatternAndMode(t *testing.T) {
	app := http.NewServeMux()
	app.HandleFunc("GET /channels/{id}/messages", func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusCreated)
	})
	root := http.NewServeMux()
	root.Handle("GET /metrics", MetricsHandler())
	root.Handle("/", Chain(app, Identity, Mode("A0"), Metrics, Mode1Semaphore, ServerTiming))

	req := httptest.NewRequest(http.MethodGet, "/channels/1789000000000000030/messages", nil)
	req.Header.Set("X-User-Id", "1789000000000000101")
	req.Header.Set("X-DB-Mode", "2")
	root.ServeHTTP(httptest.NewRecorder(), req)

	rec := httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := rec.Body.String()
	want := `http_request_duration_seconds_count{route="GET /channels/{id}/messages",mode="2",step="A11",status="201"} 1`
	if !strings.Contains(body, want) {
		t.Fatalf("missing %q in:\n%s", want, body)
	}
	if strings.Contains(body, "1789000000000000030") {
		t.Fatalf("raw ID leaked into labels:\n%s", body)
	}
	if !strings.Contains(body, `le="+Inf"} 1`) || !strings.Contains(body, `le="0.1"} 1`) {
		t.Fatalf("bucket lines wrong:\n%s", body)
	}
}
