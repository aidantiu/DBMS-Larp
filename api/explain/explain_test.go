package explain

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

const testManifest = `{
  "version": 1,
  "queries": [
    {"name": "channel_page",
     "parameters": [{"name": "channel_id", "type": "bigint"}, {"name": "limit", "type": "integer"}],
     "variants": [
       {"file": "channel_page__raw.sql", "steps": ["A0", "A1", "A1b", "A2"]},
       {"file": "channel_page__sql.sql", "steps": ["A3", "A11"]}
     ]},
    {"name": "message_insert",
     "parameters": [{"name": "id", "type": "bigint"}, {"name": "body", "type": "text"}],
     "variants": [{"file": "message_insert.sql", "steps": ["A0", "A11"]}]}
  ]
}`

func writeQueries(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"manifest.json":         testManifest,
		"channel_page__raw.sql": "SELECT id FROM t WHERE channel_id = $1 ORDER BY id DESC LIMIT $2;\n",
		"channel_page__sql.sql": "SELECT id FROM t WHERE channel_id = $1 ORDER BY id DESC LIMIT ($2::integer + 1);",
		"message_insert.sql":    "INSERT INTO t (id, channel_id, body) VALUES ($1, 1, $2);",
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

type fakeExec struct {
	sql  string
	args []any
	err  error
}

func (f *fakeExec) Explain(_ context.Context, sql string, args []any) ([]byte, error) {
	f.sql, f.args = sql, args
	if f.err != nil {
		return nil, f.err
	}
	return []byte(`[{"Plan":{"Node Type":"Seq Scan"}}]`), nil
}

func newTestHandler(t *testing.T, exec Executor) *Handler {
	t.Helper()
	reg, err := LoadRegistry(writeQueries(t))
	if err != nil {
		t.Fatal(err)
	}
	return NewHandler(reg, exec)
}

func post(h http.Handler, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/explain", strings.NewReader(body))
	req.Header.Set("X-User-Id", "42")
	rec := httptest.NewRecorder()
	middleware.Chain(h, middleware.RequestID, middleware.Identity, middleware.Mode("A0")).ServeHTTP(rec, req)
	return rec
}

func TestLoadRegistry(t *testing.T) {
	reg, err := LoadRegistry(writeQueries(t))
	if err != nil {
		t.Fatal(err)
	}
	if reg.Len() != 2 {
		t.Fatalf("Len = %d, want 2", reg.Len())
	}
	empty, err := LoadRegistry(t.TempDir()) // no manifest
	if err != nil || empty.Len() != 0 {
		t.Fatalf("missing manifest: len=%d err=%v", empty.Len(), err)
	}
	for name, bad := range map[string]string{
		"path traversal file": `{"version":1,"queries":[{"name":"q","parameters":[],"variants":[{"file":"../x.sql","steps":["A0"]}]}]}`,
		"unknown type":        `{"version":1,"queries":[{"name":"q","parameters":[{"name":"p","type":"money"}],"variants":[]}]}`,
		"step twice":          `{"version":1,"queries":[{"name":"q","parameters":[],"variants":[{"file":"a.sql","steps":["A0"]},{"file":"a.sql","steps":["A0"]}]}]}`,
		"wrong version":       `{"version":2,"queries":[]}`,
	} {
		dir := t.TempDir()
		_ = os.WriteFile(filepath.Join(dir, "manifest.json"), []byte(bad), 0o600)
		_ = os.WriteFile(filepath.Join(dir, "a.sql"), []byte("SELECT 1"), 0o600)
		if _, err := LoadRegistry(dir); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestSelectsVariantByStepAndBindsParams(t *testing.T) {
	exec := &fakeExec{}
	h := newTestHandler(t, exec)
	rec := post(h, `{"query_name":"channel_page","params":["9007199254740993",50],"mode_or_step":"2"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	if !strings.Contains(exec.sql, "+ 1)") || strings.HasSuffix(exec.sql, ";") {
		t.Errorf("mode 2 (A11) should use the keyset variant without ';': %q", exec.sql)
	}
	// A string ID above 2^53 keeps full precision.
	if exec.args[0] != int64(9007199254740993) || exec.args[1] != int64(50) {
		t.Errorf("args = %#v", exec.args)
	}
	var plan []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &plan); err != nil || len(plan) != 1 {
		t.Errorf("body is not the raw plan array: %s", rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type = %q", ct)
	}

	post(h, `{"query_name":"channel_page","params":["7",50],"mode_or_step":"A1b"}`)
	if strings.Contains(exec.sql, "+ 1)") {
		t.Errorf("A1b should use the raw variant: %q", exec.sql)
	}
}

func TestRejections(t *testing.T) {
	cases := []struct {
		name, body string
		want       int
	}{
		{"unknown query", `{"query_name":"drop_all","params":[],"mode_or_step":"A0"}`, 404},
		{"no variant at step", `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A5"}`, 404},
		{"raw SQL field", `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0","sql":"DROP TABLE t"}`, 400},
		{"missing params", `{"query_name":"channel_page","mode_or_step":"A0"}`, 400},
		{"wrong arity", `{"query_name":"channel_page","params":["1"],"mode_or_step":"A0"}`, 400},
		{"integer overflow", `{"query_name":"channel_page","params":["1",2147483648],"mode_or_step":"A0"}`, 400},
		{"fractional id", `{"query_name":"channel_page","params":[1.5,1],"mode_or_step":"A0"}`, 400},
		{"text for bigint", `{"query_name":"channel_page","params":["1; DROP TABLE t",1],"mode_or_step":"A0"}`, 400},
		{"A9 skipped", `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A9"}`, 400},
		{"trailing data", `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0"} {}`, 400},
	}
	h := newTestHandler(t, &fakeExec{})
	for _, c := range cases {
		if rec := post(h, c.body); rec.Code != c.want {
			t.Errorf("%s: got %d, want %d (%s)", c.name, rec.Code, c.want, rec.Body)
		}
	}
}

func TestRequiresIdentity(t *testing.T) {
	h := newTestHandler(t, &fakeExec{})
	req := httptest.NewRequest(http.MethodPost, "/explain", strings.NewReader(`{}`))
	rec := httptest.NewRecorder()
	middleware.Chain(h, middleware.Identity).ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Errorf("got %d, want 401", rec.Code)
	}
}

func TestNoDatabaseIs503(t *testing.T) {
	h := newTestHandler(t, nil)
	if rec := post(h, `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0"}`); rec.Code != 503 {
		t.Errorf("got %d, want 503", rec.Code)
	}
}

func TestRateLimitFivePerRollingMinute(t *testing.T) {
	h := newTestHandler(t, &fakeExec{})
	now := time.Unix(1_765_000_000, 0)
	h.limit.now = func() time.Time { return now }
	body := `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0"}`
	for i := range 5 {
		if rec := post(h, body); rec.Code != 200 {
			t.Fatalf("request %d: got %d", i+1, rec.Code)
		}
		now = now.Add(10 * time.Second)
	}
	rec := post(h, body)
	if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("6th request: got %d", rec.Code)
	}
	// Invalid requests do not consume the budget.
	if rec := post(h, `{"query_name":"nope","params":[],"mode_or_step":"A0"}`); rec.Code != 404 {
		t.Errorf("unknown query while limited: got %d, want 404", rec.Code)
	}
	now = now.Add(11 * time.Second) // first hit is now older than a minute
	if rec := post(h, body); rec.Code != 200 {
		t.Errorf("after window: got %d, want 200", rec.Code)
	}
}

func TestDatabaseErrorsAreClassified(t *testing.T) {
	for code, want := range map[string]int{"57014": 503, "55P03": 503, "22P02": 400, "42P01": 500} {
		h := newTestHandler(t, &fakeExec{err: &pgconn.PgError{Code: code, Message: "secret detail"}})
		rec := post(h, `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0"}`)
		if rec.Code != want || strings.Contains(rec.Body.String(), "secret detail") {
			t.Errorf("%s: got %d %s", code, rec.Code, rec.Body)
		}
	}
	h := newTestHandler(t, &fakeExec{err: errors.New("conn refused")})
	if rec := post(h, `{"query_name":"channel_page","params":["1",1],"mode_or_step":"A0"}`); rec.Code != 500 {
		t.Errorf("generic error: got %d", rec.Code)
	}
}

// TestPostgres runs against a real database when EXPLAIN_TEST_DATABASE_URL is set.
// It proves bound parameters reach EXPLAIN ANALYZE and that writes are rolled back.
func TestPostgres(t *testing.T) {
	url := os.Getenv("EXPLAIN_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("EXPLAIN_TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	if _, err := conn.Exec(ctx, `DROP TABLE IF EXISTS t; CREATE TABLE t (id bigint PRIMARY KEY, channel_id bigint, body text)`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = conn.Exec(ctx, `DROP TABLE IF EXISTS t`) })

	exec, err := NewPgExecutor(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer exec.Close()
	h := newTestHandler(t, exec)

	rec := post(h, `{"query_name":"channel_page","params":["1",25],"mode_or_step":"A0"}`)
	if rec.Code != 200 {
		t.Fatalf("read plan: %d %s", rec.Code, rec.Body)
	}
	var plan []struct {
		Plan          map[string]any `json:"Plan"`
		ExecutionTime float64        `json:"Execution Time"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &plan); err != nil || len(plan) != 1 || plan[0].Plan == nil {
		t.Fatalf("not an ANALYZE plan: %s", rec.Body)
	}
	if !strings.Contains(rec.Body.String(), "Shared Hit Blocks") {
		t.Errorf("BUFFERS missing from plan")
	}

	rec = post(h, `{"query_name":"message_insert","params":["5","hello"],"mode_or_step":"A0"}`)
	if rec.Code != 200 {
		t.Fatalf("write plan: %d %s", rec.Code, rec.Body)
	}
	var n int
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM t`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("EXPLAIN ANALYZE INSERT was not rolled back: rows=%d err=%v", n, err)
	}

	// Lock contention fails fast instead of queueing behind live traffic.
	if _, err := conn.Exec(ctx, `INSERT INTO t VALUES (5, 1, 'live')`); err != nil {
		t.Fatal(err)
	}
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `LOCK TABLE t IN ACCESS EXCLUSIVE MODE`); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	rec = post(h, `{"query_name":"channel_page","params":["1",25],"mode_or_step":"A0"}`)
	_ = tx.Rollback(ctx)
	if rec.Code != 503 || time.Since(start) > 10*time.Second {
		t.Errorf("locked table: got %d after %s, want 503 within lock_timeout", rec.Code, time.Since(start))
	}
}
