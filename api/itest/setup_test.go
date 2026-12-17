// Package itest runs the leaderboard and match code against a real PostgreSQL
// loaded with JC's schema files. Tests skip unless TEST_DATABASE_URL is set.
//
//	TEST_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/postgres?sslmode=disable \
//	DB_SCHEMA_DIR=../../db go test ./itest/ -v
//
// Each test creates and drops its own database, so the server may be shared.
package itest

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aidantiu/DBMS-Larp/api/rank"
)

// Seed shape: server 1 has 300 rated players with many exact MMR ties,
// server 2 has the first 50 of them with different ratings. IDs are above
// 2^53 so any float conversion would show up as a wrong order.
const (
	server1   int64 = 1789000000000000001
	server2   int64 = 1789000000000000002
	userBase  int64 = 1789000000000001000
	nUsers          = 300
	nServer2        = 50
	nonMember int64 = 1789000000000009999 // a user who is in no server
)

func userID(n int) int64 { return userBase + int64(n) }

var dbSeq atomic.Int64

func schemaDir(t *testing.T) string {
	dir := os.Getenv("DB_SCHEMA_DIR")
	if dir == "" {
		dir = filepath.Join("..", "..", "db")
	}
	if _, err := os.Stat(filepath.Join(dir, "3nf_base.sql")); err != nil {
		t.Skipf("JC's schema not found in %s (set DB_SCHEMA_DIR)", dir)
	}
	return dir
}

// newDB creates a fresh database loaded to the given migrations and seeded.
func newDB(t *testing.T, migrations ...string) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("TEST_DATABASE_URL")
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	dir := schemaDir(t)
	ctx := context.Background()

	admin, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	name := fmt.Sprintf("daniel_it_%d_%d", os.Getpid(), dbSeq.Add(1))
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = admin.Exec(ctx, "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
		_ = admin.Close(ctx)
	})

	cfg, err := pgxpool.ParseConfig(url)
	if err != nil {
		t.Fatal(err)
	}
	cfg.ConnConfig.Database = name
	cfg.MaxConns = 32
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)

	files := []string{"reference.sql", "0nf_slow.sql", "3nf_base.sql", "state.sql"}
	for _, m := range migrations {
		files = append(files, filepath.Join("migrations", "ablation", m+".sql"))
	}
	for _, f := range files {
		loadFile(t, pool, filepath.Join(dir, f))
	}
	seed(t, pool)
	return pool
}

// loadFile runs a psql script, dropping its backslash meta-commands.
func loadFile(t *testing.T, pool *pgxpool.Pool, path string) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var keep []string
	for _, line := range strings.Split(string(b), "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), `\`) {
			keep = append(keep, line)
		}
	}
	if _, err := pool.Exec(context.Background(), strings.Join(keep, "\n"), pgx.QueryExecModeSimpleProtocol); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
}

// applyMigration moves an existing database forward one step (A11 here).
func applyMigration(t *testing.T, pool *pgxpool.Pool, step string) {
	loadFile(t, pool, filepath.Join(schemaDir(t), "migrations", "ablation", step+".sql"))
}

func mmrFor(n int, server int64) int {
	if server == server1 {
		return 1400 + (n*37%13)*25 // 13 distinct values: about 23 players per tie
	}
	return 1300 + (n*11%7)*50
}

func seed(t *testing.T, pool *pgxpool.Pool) {
	t.Helper()
	ctx := context.Background()
	stmts := []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO servers (id, name, is_synthetic) VALUES ($1, 'LCK test', true), ($2, 'LEC test', true)`, []any{server1, server2}},
		{`INSERT INTO users (id, name, is_synthetic) SELECT $1::bigint + n, 'Player ' || n, true FROM generate_series(0, $2::int - 1) n`, []any{userBase, nUsers}},
		{`INSERT INTO users (id, name, is_synthetic) VALUES ($1, 'Lurker', true)`, []any{nonMember}},
		{`INSERT INTO server_members SELECT $1, $2::bigint + n, now() FROM generate_series(0, $3::int - 1) n`, []any{server1, userBase, nUsers}},
		{`INSERT INTO server_members SELECT $1, $2::bigint + n, now() FROM generate_series(0, $3::int - 1) n`, []any{server2, userBase, nServer2}},
		{`INSERT INTO channels (id, server_id, name, category) VALUES
			(1789000000000000030, $1, 'general', 'Text'), (1789000000000000031, $1, 'match-results', 'Text'),
			(1789000000000000032, $2, 'general', NULL), (1789000000000000033, $2, 'match-results', NULL)`, []any{server1, server2}},
	}
	for _, s := range stmts {
		if _, err := pool.Exec(ctx, s.sql, s.args...); err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	for _, s := range []struct {
		id int64
		n  int
	}{{server1, nUsers}, {server2, nServer2}} {
		for i := range s.n {
			m := mmrFor(i, s.id)
			if _, err := pool.Exec(ctx, `INSERT INTO player_ratings (server_id, user_id, mmr, is_synthetic) VALUES ($1, $2, $3, true)`, s.id, userID(i), m); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, `INSERT INTO player_stats_raw (server_id, user_id, server_name, user_name, mmr, is_synthetic)
				SELECT $1, u.id, s.name, u.name, $3, true FROM users u, servers s WHERE u.id = $2 AND s.id = $1`, s.id, userID(i), m); err != nil {
				t.Fatal(err)
			}
		}
	}
	if _, err := pool.Exec(ctx, `ANALYZE`); err != nil {
		t.Fatal(err)
	}
}

// reference reads a server's ratings from the active representation and ranks them in Go.
func reference(t *testing.T, pool *pgxpool.Pool, server int64, raw bool) []rank.Rank {
	t.Helper()
	table := "player_ratings"
	if raw {
		table = "player_stats_raw"
	}
	rows, err := pool.Query(context.Background(), "SELECT user_id, mmr FROM "+table+" WHERE server_id = $1", server)
	if err != nil {
		t.Fatal(err)
	}
	ratings, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (rank.Rating, error) {
		var x rank.Rating
		return x, r.Scan(&x.UserID, &x.MMR)
	})
	if err != nil {
		t.Fatal(err)
	}
	return rank.Reference(ratings)
}

func sumMMR(t *testing.T, pool *pgxpool.Pool, server int64, raw bool) int64 {
	t.Helper()
	table := "player_ratings"
	if raw {
		table = "player_stats_raw"
	}
	var s int64
	if err := pool.QueryRow(context.Background(), "SELECT sum(mmr) FROM "+table+" WHERE server_id = $1", server).Scan(&s); err != nil {
		t.Fatal(err)
	}
	return s
}
