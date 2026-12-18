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

// db_query_duration_seconds carries the request's database time (the X-Query-Time-Ms value),
// labelled like the request histogram but without status; requests without DB work add nothing.
func TestMetricsRecordsDatabaseTime(t *testing.T) {
	app := http.NewServeMux()
	app.HandleFunc("GET /servers/{id}/leaderboard", func(w http.ResponseWriter, r *http.Request) {
		TimingFromContext(r.Context()).DBMs = 42
	})
	app.HandleFunc("GET /servers/{id}/no-db", func(w http.ResponseWriter, r *http.Request) {})
	root := http.NewServeMux()
	root.Handle("GET /metrics", MetricsHandler())
	root.Handle("/", Chain(app, RequestID, Identity, Mode("A0"), Metrics, Mode1Semaphore, ServerTiming))

	for _, path := range []string{"/servers/1789000000000000001/leaderboard", "/servers/1789000000000000001/no-db"} {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.Header.Set("X-User-Id", "1789000000000000101")
		req.Header.Set("X-DB-Mode", "A3")
		root.ServeHTTP(httptest.NewRecorder(), req)
	}

	rec := httptest.NewRecorder()
	root.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := rec.Body.String()
	lbl := `route="GET /servers/{id}/leaderboard",mode="ablation",step="A3"`
	for _, want := range []string{
		`db_query_duration_seconds_bucket{` + lbl + `,le="0.025"} 0`,
		`db_query_duration_seconds_bucket{` + lbl + `,le="0.05"} 1`,
		`db_query_duration_seconds_sum{` + lbl + `} 0.042`,
		`db_query_duration_seconds_count{` + lbl + `} 1`,
		`http_request_duration_seconds_count{route="GET /servers/{id}/no-db",mode="ablation",step="A3",status="200"} 1`,
	} {
		if !strings.Contains(body, want) {
			t.Fatalf("missing %q in:\n%s", want, body)
		}
	}
	if strings.Contains(body, `db_query_duration_seconds_count{route="GET /servers/{id}/no-db"`) {
		t.Fatalf("request without database time was observed:\n%s", body)
	}
}
