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

func seedTestSQL(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	for _, line := range strings.Split(string(b), "\n") {
		line = strings.TrimSuffix(line, "\r")
		if strings.HasPrefix(line, `\ir `) {
			out.WriteString(seedTestSQL(t, filepath.Join(filepath.Dir(path), strings.TrimPrefix(line, `\ir `))))
		} else if !strings.HasPrefix(line, `\`) {
			out.WriteString(line)
			out.WriteByte('\n')
		}
	}
	return out.String()
}
func TestRedisSQLBootstrapAndK6Export(t *testing.T) {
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
	name := fmt.Sprintf("seeder_redis_test_%d", time.Now().UnixNano())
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
	if _, err = conn.Exec(ctx, seedTestSQL(t, "../db/bootstrap.sql")); err != nil {
		t.Fatal(err)
	}
	if _, err = conn.Exec(ctx, `INSERT INTO users(id,name,is_synthetic) SELECT 9007199254740992+g,'Fixture'||g,true FROM generate_series(1,12) g;
 INSERT INTO servers(id,name,is_synthetic) VALUES (42,'Fixture A',true),(43,'Fixture B',true);
 INSERT INTO server_members SELECT 42,id,'2024-01-01' FROM users;
 INSERT INTO server_members SELECT 43,id,'2024-01-01' FROM users ORDER BY id LIMIT 10;
 INSERT INTO player_ratings SELECT server_id,user_id,CASE WHEN server_id=42 THEN 1500 ELSE 1400 END,true FROM server_members;
 INSERT INTO channels(id,server_id,name,category) VALUES (4201,42,'general','Text'),(4202,42,'match-results','Text'),(4301,43,'general','Text'),(4302,43,'match-results','Text');`); err != nil {
		t.Fatal(err)
	}
	parsed, err := url.Parse(dsn)
	if err != nil || parsed.Scheme == "" {
		t.Fatal("TEST_DATABASE_URL must be a PostgreSQL URL")
	}
	parsed.Path = "/" + name
	t.Setenv("DATABASE_URL", parsed.String())
	mini := miniredis.RunT(t)
	t.Setenv("REDIS_URL", "redis://"+mini.Addr())
	client := redis.NewClient(&redis.Options{Addr: mini.Addr()})
	defer func() { _ = client.Close() }()
	if err = client.Set(ctx, "unrelated", "keep", 0).Err(); err != nil {
		t.Fatal(err)
	}
	if err = client.ZAdd(ctx, rankKey(44), redis.Z{Score: 1500, Member: rankMember(9)}).Err(); err != nil {
		t.Fatal(err)
	}
	if err = redisSync(); err != nil {
		t.Fatal(err)
	}
	rows, err := conn.Query(ctx, `SELECT server_id,user_id,mmr,row_number() OVER (PARTITION BY server_id ORDER BY mmr DESC,user_id DESC)-1 FROM player_ratings`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	checked := 0
	for rows.Next() {
		var server, user, rank int64
		var mmr int
		if err = rows.Scan(&server, &user, &mmr, &rank); err != nil {
			t.Fatal(err)
		}
		score, e := client.ZScore(ctx, rankKey(server), rankMember(user)).Result()
		if e != nil || score != float64(mmr) {
			t.Fatal("score differs from SQL")
		}
		actual, e := client.ZRevRank(ctx, rankKey(server), rankMember(user)).Result()
		if e != nil || actual != rank {
			t.Fatal("rank differs from numeric SQL ordering")
		}
		checked++
	}
	if err = rows.Err(); err != nil {
		t.Fatal(err)
	}
	if checked != 22 {
		t.Fatal("wrong SQL bootstrap cardinality")
	}
	if client.Exists(ctx, rankKey(44)).Val() != 0 || client.Get(ctx, "unrelated").Val() != "keep" {
		t.Fatal("stale/unrelated key handling failed")
	}
	var exported []byte
	if err = conn.QueryRow(ctx, seedTestSQL(t, "k6-data.sql")).Scan(&exported); err != nil {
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
		t.Fatal("eligible k6 servers missing")
	}
	for _, server := range data.Servers {
		if len(server.Users) < 10 || len(server.Channels) < 2 || server.Summary == "" {
			t.Fatal("k6 server cannot supply a match")
		}
		var count int
		if err = conn.QueryRow(ctx, "SELECT count(*) FROM server_members WHERE server_id=$1::bigint AND user_id=ANY($2::text[]::bigint[])", server.ID, server.Users).Scan(&count); err != nil {
			t.Fatal(err)
		}
		if count != len(server.Users) {
			t.Fatal("k6 export contains a nonmember")
		}
	}
}
