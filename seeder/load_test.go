package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

func bootstrapSQL(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSuffix(line, "\r")
		if strings.HasPrefix(line, `\ir `) {
			out.WriteString(bootstrapSQL(t, filepath.Join(filepath.Dir(path), strings.TrimPrefix(line, `\ir `))))
		} else if !strings.HasPrefix(line, `\`) {
			out.WriteString(line)
			out.WriteByte('\n')
		}
	}
	return out.String()
}
func TestLoadBothSchemasAndRedisSync(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("TEST_DATABASE_URL required; CI supplies PostgreSQL")
	}
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Fatal("test database connection failed")
	}
	defer func() { _ = admin.Close(ctx) }()
	name := fmt.Sprintf("seeder_test_%d", time.Now().UnixNano())
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	defer func() { _, _ = admin.Exec(ctx, "DROP DATABASE "+pgx.Identifier{name}.Sanitize()+" WITH (FORCE)") }()
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid test DSN")
	}
	cfg.Database = name
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close(ctx) }()
	if _, err = conn.Exec(ctx, bootstrapSQL(t, "../db/bootstrap.sql")); err != nil {
		t.Fatal(err)
	}
	parsed, err := url.Parse(dsn)
	if err != nil || parsed.Scheme == "" {
		t.Fatal("TEST_DATABASE_URL must be a PostgreSQL URL")
	}
	parsed.Path = "/" + name
	t.Setenv("DATABASE_URL", parsed.String())
	raw := fixture(t, nil)
	real := filepath.Join(t.TempDir(), "real")
	mixed := filepath.Join(t.TempDir(), "mixed")
	if err = importSources(raw, real, 42); err != nil {
		t.Fatal(err)
	}
	if err = composeDataset(real, mixed, 42, 0.002); err != nil {
		t.Fatal(err)
	}
	// A late COPY failure must roll back every earlier table.
	original, err := os.ReadFile(filepath.Join(mixed, "matches_raw.csv"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(mixed, "matches_raw.csv"), append(original, []byte("invalid,row\n")...), 0600); err != nil {
		t.Fatal(err)
	}
	var evidence datasetEvidence
	b, err := os.ReadFile(filepath.Join(mixed, "DATASET.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(b, &evidence); err != nil {
		t.Fatal(err)
	}
	// Valid CSV but wrong table shape: refresh the test-only manifest to reach COPY.
	evidence.Tables, err = csvEvidence(mixed)
	if err == nil {
		t.Fatal("inconsistent CSV width accepted")
	}
	if err = os.WriteFile(filepath.Join(mixed, "matches_raw.csv"), []byte("1,2,3,4,5,6,7,8,9\n"), 0600); err != nil {
		t.Fatal(err)
	}
	evidence.Tables, err = csvEvidence(mixed)
	if err != nil {
		t.Fatal(err)
	}
	if err = saveJSON(filepath.Join(mixed, "DATASET.json"), evidence); err != nil {
		t.Fatal(err)
	}
	if err = loadDataset(mixed); err == nil {
		t.Fatal("invalid COPY accepted")
	}
	var count int
	if err = conn.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatal("failed load left partial data")
	}
	if err = os.WriteFile(filepath.Join(mixed, "matches_raw.csv"), original, 0600); err != nil {
		t.Fatal(err)
	}
	evidence.Tables, err = csvEvidence(mixed)
	if err != nil {
		t.Fatal(err)
	}
	if err = saveJSON(filepath.Join(mixed, "DATASET.json"), evidence); err != nil {
		t.Fatal(err)
	}
	if err = loadDataset(mixed); err != nil {
		t.Fatal(err)
	}
	if _, err = conn.Exec(ctx, bootstrapSQL(t, "../db/validate-seed.sql")); err != nil {
		t.Fatal(err)
	}
	if err = conn.QueryRow(ctx, "SELECT count(*) FROM matches WHERE NOT is_synthetic").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Fatal("real provenance not loaded")
	}
	if err = conn.QueryRow(ctx, "SELECT count(*) FROM match_ingestions").Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1000 {
		t.Fatal("historical replay ledger missing")
	}
	var exported []byte
	if err = conn.QueryRow(ctx, bootstrapSQL(t, "k6-data.sql")).Scan(&exported); err != nil {
		t.Fatal(err)
	}
	var data struct {
		Servers []struct {
			ID       string   `json:"id"`
			Users    []string `json:"users"`
			Channels []string `json:"channels"`
			Summary  string   `json:"match_results_channel"`
		} `json:"servers"`
	}
	if err = json.Unmarshal(exported, &data); err != nil {
		t.Fatal(err)
	}
	if len(data.Servers) != 2 {
		t.Fatal("k6 export omitted eligible servers")
	}
	for _, server := range data.Servers {
		if len(server.Users) < 10 || len(server.Channels) < 2 || server.Summary == "" {
			t.Fatal("k6 server cannot supply a ten-player match")
		}
		if err = conn.QueryRow(ctx, "SELECT count(*) FROM server_members WHERE server_id=$1::bigint AND user_id=ANY($2::text[]::bigint[])", server.ID, server.Users).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != len(server.Users) {
			t.Fatal("k6 export contains nonmembers")
		}
	}
	if err = loadDataset(mixed); err == nil {
		t.Fatal("populated database overwritten")
	}
	mini := miniredis.RunT(t)
	t.Setenv("REDIS_URL", "redis://"+mini.Addr())
	if err = redisSync(); err != nil {
		t.Fatal(err)
	}
	client := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer func() { _ = client.Close() }()
	rows, err := conn.Query(ctx, "SELECT server_id,user_id,mmr FROM player_ratings")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var r ratingRow
		if err = rows.Scan(&r.Server, &r.User, &r.MMR); err != nil {
			t.Fatal(err)
		}
		score, e := client.ZScore(ctx, rankKey(r.Server), rankMember(r.User)).Result()
		if e != nil || score != float64(r.MMR) {
			t.Fatalf("Redis differs from PostgreSQL: %v", e)
		}
	}
	if err = rows.Err(); err != nil {
		t.Fatal(err)
	}
}
