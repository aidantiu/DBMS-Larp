package middleware

import (
	"compress/gzip"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func serveGzip(t *testing.T, accept string, h http.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	if accept != "" {
		req.Header.Set("Accept-Encoding", accept)
	}
	rec := httptest.NewRecorder()
	Gzip(h).ServeHTTP(rec, req)
	return rec
}

func gunzip(t *testing.T, body io.Reader) string {
	t.Helper()
	zr, err := gzip.NewReader(body)
	if err != nil {
		t.Fatalf("not a gzip stream: %v", err)
	}
	b, err := io.ReadAll(zr)
	if err != nil {
		t.Fatalf("read gzip: %v", err)
	}
	return string(b)
}

func TestGzipCompressesJSONForGzipClients(t *testing.T) {
	body := `{"messages":[` + strings.Repeat(`{"author":"FakerJinx42","content":"baron draft gank"},`, 50) + `{}]}`
	rec := serveGzip(t, "gzip, deflate", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Length", "999")
		_, _ = io.WriteString(w, body)
	})
	if got := rec.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("Content-Encoding = %q, want gzip", got)
	}
	if rec.Header().Get("Content-Length") != "" {
		t.Fatal("stale Content-Length kept on a compressed body")
	}
	if rec.Body.Len() >= len(body) {
		t.Fatalf("compressed %d bytes, original %d", rec.Body.Len(), len(body))
	}
	if got := gunzip(t, rec.Body); got != body {
		t.Fatal("round-trip body differs")
	}
}

func TestGzipLeavesOtherClientsAlone(t *testing.T) {
	for _, accept := range []string{"", "identity", "gzip;q=0", "br"} {
		rec := serveGzip(t, accept, func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.WriteString(w, "plain")
		})
		if rec.Header().Get("Content-Encoding") != "" || rec.Body.String() != "plain" {
			t.Errorf("Accept-Encoding %q: got encoding %q body %q", accept, rec.Header().Get("Content-Encoding"), rec.Body.String())
		}
	}
}

func TestGzipBodylessResponses(t *testing.T) {
	rec := serveGzip(t, "gzip", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })
	if rec.Header().Get("Content-Encoding") != "" || rec.Body.Len() != 0 {
		t.Fatalf("204 got encoding %q and %d body bytes", rec.Header().Get("Content-Encoding"), rec.Body.Len())
	}
	// A 201 with no body is still declared gzip, so it must be a valid empty stream.
	rec = serveGzip(t, "gzip", func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusCreated) })
	if rec.Code != http.StatusCreated || gunzip(t, rec.Body) != "" {
		t.Fatal("empty 201 is not a decodable empty gzip stream")
	}
}
