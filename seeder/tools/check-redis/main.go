// Offline read-only audit after seeder redis-sync. Keep rating writers stopped.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "rank audit:", err)
		os.Exit(1)
	}
}
func run() error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Hour)
	defer cancel()
	if os.Getenv("DATABASE_URL") == "" || os.Getenv("REDIS_URL") == "" {
		return errors.New("DATABASE_URL and REDIS_URL required; stop writers before auditing")
	}
	conn, err := pgx.Connect(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		return errors.New("PostgreSQL connection failed; credentials omitted")
	}
	defer func() { _ = conn.Close(context.Background()) }()
	opts, err := redis.ParseURL(os.Getenv("REDIS_URL"))
	if err != nil {
		return errors.New("invalid Redis URL; credentials omitted")
	}
	client := redis.NewClient(opts)
	defer func() { _ = client.Close() }()
	rows, err := conn.Query(ctx, `SELECT server_id,user_id,mmr,row_number() OVER (PARTITION BY server_id ORDER BY mmr DESC,user_id DESC)-1,count(*) OVER (PARTITION BY server_id) FROM player_ratings ORDER BY server_id,mmr DESC,user_id DESC`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type pending struct {
		score    *redis.FloatCmd
		rank     *redis.IntCmd
		mmr      int
		expected int64
	}
	pipe := client.Pipeline()
	batch := make([]pending, 0, 1000)
	var checked int64
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		if _, e := pipe.Exec(ctx); e != nil {
			return e
		}
		for _, p := range batch {
			if p.score.Val() != float64(p.mmr) || p.rank.Val() != p.expected {
				return errors.New("Redis score/rank differs from independent SQL ordering")
			}
		}
		checked += int64(len(batch))
		batch = batch[:0]
		return nil
	}
	var last int64
	servers := 0
	for rows.Next() {
		var server, user, rank, cardinality int64
		var mmr int
		if err = rows.Scan(&server, &user, &mmr, &rank, &cardinality); err != nil {
			return err
		}
		key, member := fmt.Sprintf("rank:{%d}", server), fmt.Sprintf("%020d", user)
		if server != last {
			last = server
			servers++
			actual, e := client.ZCard(ctx, key).Result()
			if e != nil {
				return e
			}
			if actual != cardinality {
				return errors.New("Redis server cardinality differs from SQL")
			}
		}
		batch = append(batch, pending{pipe.ZScore(ctx, key, member), pipe.ZRevRank(ctx, key, member), mmr, rank})
		if len(batch) == cap(batch) {
			if err = flush(); err != nil {
				return err
			}
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = flush(); err != nil {
		return err
	}
	rankSets := map[string]bool{}
	iter := client.Scan(ctx, 0, "rank:{*}", 1000).Iterator()
	for iter.Next(ctx) {
		var id int64
		key := iter.Val()
		if _, e := fmt.Sscanf(key, "rank:{%d}", &id); e == nil && id > 0 && key == fmt.Sprintf("rank:{%d}", id) {
			rankSets[key] = true
		}
	}
	if err = iter.Err(); err != nil {
		return err
	}
	if len(rankSets) != servers {
		return errors.New("unexpected extra/missing canonical rank sets")
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{"checked_ratings": checked, "servers": servers, "mismatches": 0, "method": "every PostgreSQL row compared with Redis ZSCORE and ZREVRANK; SQL row_number ordered by mmr DESC,user_id DESC", "writers": "stopped; offline audit"})
}
