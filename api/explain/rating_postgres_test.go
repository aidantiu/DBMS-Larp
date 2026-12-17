package explain

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
)

// Keep integration tests in a schema they own, including when several packages
// share the PostgreSQL CI service. Never drop an unrelated table in public.
func isolatedPostgresURL(t *testing.T) string {
	t.Helper()
	databaseURL := os.Getenv("EXPLAIN_TEST_DATABASE_URL")
	if databaseURL == "" {
		databaseURL = os.Getenv("TEST_DATABASE_URL")
	}
	if databaseURL == "" {
		t.Skip("EXPLAIN_TEST_DATABASE_URL or TEST_DATABASE_URL not set")
	}
	var withSearchPath func(schema string) string
	if strings.HasPrefix(databaseURL, "postgres://") || strings.HasPrefix(databaseURL, "postgresql://") {
		parsed, err := url.Parse(databaseURL)
		if err != nil {
			t.Fatal("integration database URL is invalid")
		}
		withSearchPath = func(schema string) string {
			params := parsed.Query()
			params.Set("search_path", schema+",public")
			u := *parsed
			u.RawQuery = params.Encode()
			return u.String()
		}
	} else {
		// keyword/value DSN
		withSearchPath = func(schema string) string {
			return databaseURL + " search_path=" + schema + ",public"
		}
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	schema := fmt.Sprintf("explain_it_%d_%d", os.Getpid(), time.Now().UnixNano())
	quoted := pgx.Identifier{schema}.Sanitize()
	if _, err := admin.Exec(ctx, "CREATE SCHEMA "+quoted); err != nil {
		_ = admin.Close(ctx)
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(ctx, "DROP SCHEMA "+quoted+" CASCADE")
		_ = admin.Close(ctx)
	})
	return withSearchPath(schema)
}

func loadSchemaFile(t *testing.T, conn *pgx.Conn, name string) {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join("..", "..", "db", name))
	if err != nil {
		t.Fatal(err)
	}
	var statements []string
	for _, line := range strings.Split(string(contents), "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), `\`) {
			statements = append(statements, line)
		}
	}
	if _, err := conn.Exec(context.Background(), strings.Join(statements, "\n"), pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatalf("load %s: %v", name, err)
	}
}

func TestRatingWritePlansRespectPhysicalA11(t *testing.T) {
	databaseURL := isolatedPostgresURL(t)
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	for _, file := range []string{"reference.sql", "0nf_slow.sql", "3nf_base.sql", "migrations/ablation/A6.sql"} {
		loadSchemaFile(t, conn, file)
	}
	_, err = conn.Exec(ctx, `
		INSERT INTO servers VALUES (9007199254740993,'first',true),(9007199254740994,'second',true);
		INSERT INTO users VALUES (9007199254740995,'player',true);
		INSERT INTO server_members VALUES (9007199254740993,9007199254740995,now()),(9007199254740994,9007199254740995,now());
		INSERT INTO player_ratings VALUES (9007199254740993,9007199254740995,1500,true),(9007199254740994,9007199254740995,1700,true);`)
	if err != nil {
		t.Fatal(err)
	}
	reg, err := LoadRegistry(filepath.Join("..", "..", "db", "queries"))
	if err != nil {
		t.Fatal(err)
	}
	executor, err := NewPgExecutor(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer executor.Close()
	requestPlan := func(query, mode, params string) {
		t.Helper()
		body := fmt.Sprintf(`{"query_name":%q,"params":%s,"mode_or_step":%q}`, query, params, mode)
		rec := post(NewHandler(reg, executor), body)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s/%s: got %d %s", query, mode, rec.Code, rec.Body.String())
		}
		var plan []struct{ Plan map[string]any }
		if err := json.Unmarshal(rec.Body.Bytes(), &plan); err != nil || len(plan) != 1 || plan[0].Plan == nil {
			t.Fatalf("invalid plan: %s", rec.Body.String())
		}
	}
	// Before A11 the same lock entrypoint is a no-op and must remain usable.
	requestPlan("rating_update", "A6", `["9007199254740993","9007199254740995",1525]`)
	for _, step := range []string{"A7", "A8", "A8b", "A11"} {
		loadSchemaFile(t, conn, filepath.Join("migrations", "ablation", step+".sql"))
	}
	for _, mode := range []string{"A6", "A10", "A11"} {
		for _, server := range []string{"9007199254740993", "9007199254740994"} {
			requestPlan("rating_update", mode, fmt.Sprintf(`["%s","9007199254740995",1525]`, server))
			requestPlan("rating_lock", mode, fmt.Sprintf(`["%s",["9007199254740995"]]`, server))
		}
	}
	var ratings string
	if err := conn.QueryRow(ctx, `SELECT string_agg(mmr::text,',' ORDER BY server_id) FROM player_ratings`).Scan(&ratings); err != nil || ratings != "1500,1700" {
		t.Fatalf("write plans escaped rollback: %q (%v)", ratings, err)
	}
	var bucketDrift int
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM rating_buckets b FULL JOIN
		(SELECT server_id,mmr/25 AS bucket,count(*) AS players FROM player_ratings GROUP BY 1,2) p
		USING(server_id,bucket) WHERE coalesce(b.players,0)<>coalesce(p.players,0)`).Scan(&bucketDrift); err != nil || bucketDrift != 0 {
		t.Fatalf("write plans changed buckets: %d (%v)", bucketDrift, err)
	}
}
