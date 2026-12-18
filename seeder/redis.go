package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"
)

type ratingRow struct {
	Server, User int64
	MMR          int
}
type rankRebuild struct {
	client       *redis.Client
	prefix       string
	keys         []string
	destinations []string
	old          []string
	rows         int64
}

func rankKey(server int64) string  { return "rank:{" + strconv.FormatInt(server, 10) + "}" }
func rankMember(user int64) string { return fmt.Sprintf("%020d", user) }
func canonicalRankKey(key string) bool {
	if !strings.HasPrefix(key, "rank:{") || !strings.HasSuffix(key, "}") {
		return false
	}
	value := strings.TrimSuffix(strings.TrimPrefix(key, "rank:{"), "}")
	id, err := strconv.ParseInt(value, 10, 64)
	return err == nil && id > 0 && rankKey(id) == key
}
func newRankRebuild(ctx context.Context, client *redis.Client) (*rankRebuild, error) {
	token := make([]byte, 16)
	if _, err := rand.Read(token); err != nil {
		return nil, err
	}
	b := &rankRebuild{client: client, prefix: "seeder:rank:" + hex.EncodeToString(token) + ":"}
	iter := client.Scan(ctx, 0, "rank:{*}", 1000).Iterator()
	for iter.Next(ctx) {
		key := iter.Val()
		if canonicalRankKey(key) {
			b.old = append(b.old, key)
		}
	}
	if err := iter.Err(); err != nil {
		return nil, err
	}
	return b, nil
}
func (b *rankRebuild) stage(ctx context.Context, rows []ratingRow) error {
	if len(rows) == 0 {
		return nil
	}
	pipe := b.client.Pipeline()
	for _, row := range rows {
		if row.Server <= 0 || row.User <= 0 {
			return errors.New("rating IDs must be positive")
		}
		destination := rankKey(row.Server)
		key := b.prefix + strconv.FormatInt(row.Server, 10)
		if len(b.destinations) == 0 || b.destinations[len(b.destinations)-1] != destination {
			b.keys = append(b.keys, key)
			b.destinations = append(b.destinations, destination)
		}
		pipe.ZAdd(ctx, key, redis.Z{Score: float64(row.MMR), Member: rankMember(row.User)})
		pipe.Expire(ctx, key, time.Hour)
	}
	if _, err := pipe.Exec(ctx); err != nil {
		return err
	}
	b.rows += int64(len(rows))
	return nil
}

// Standalone Redis only. Validate every staged set before the atomic swap;
// incomplete/expired staging never changes the existing live rank sets.
var publishRanks = redis.NewScript(`
local n = tonumber(ARGV[1])
for i=1,n do
 if redis.call('TYPE',KEYS[i]).ok ~= 'zset' then return redis.error_reply('incomplete staged rank set') end
end
for i=1,n do
 redis.call('RENAME',KEYS[i],KEYS[n+i])
 redis.call('PERSIST',KEYS[n+i])
end
for i=2*n+1,#KEYS do redis.call('DEL',KEYS[i]) end
return n
`)

func (b *rankRebuild) publish(ctx context.Context) error {
	keys := append(append([]string{}, b.keys...), b.destinations...)
	live := map[string]bool{}
	for _, key := range b.destinations {
		live[key] = true
	}
	for _, key := range b.old {
		if !live[key] {
			keys = append(keys, key)
		}
	}
	return publishRanks.Run(ctx, b.client, keys, len(b.keys)).Err()
}
func (b *rankRebuild) cleanup() {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	for _, key := range b.keys {
		_ = b.client.Del(ctx, key).Err()
	}
}
func redisSync() error {
	address := os.Getenv("REDIS_URL")
	if address == "" {
		return errors.New("REDIS_URL is required")
	}
	opts, err := redis.ParseURL(address)
	if err != nil {
		return errors.New("invalid REDIS_URL (credentials omitted)")
	}
	client := redis.NewClient(opts)
	defer func() { _ = client.Close() }()
	ctx, cancel := context.WithTimeout(context.Background(), time.Hour)
	defer cancel()
	conn, err := databaseConnection(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close(context.Background()) }()
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	rebuild, err := newRankRebuild(ctx, client)
	if err != nil {
		return err
	}
	defer rebuild.cleanup()
	rows, err := tx.Query(ctx, "SELECT server_id,user_id,mmr FROM player_ratings ORDER BY server_id,user_id")
	if err != nil {
		return err
	}
	digest := sha256.New()
	batch := make([]ratingRow, 0, 1000)
	for rows.Next() {
		var row ratingRow
		if err = rows.Scan(&row.Server, &row.User, &row.MMR); err != nil {
			rows.Close()
			return err
		}
		fmt.Fprintf(digest, "%d,%d,%d\n", row.Server, row.User, row.MMR)
		batch = append(batch, row)
		if len(batch) == cap(batch) {
			if err = rebuild.stage(ctx, batch); err != nil {
				rows.Close()
				return err
			}
			batch = batch[:0]
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if err = rebuild.stage(ctx, batch); err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	if err = rebuild.publish(ctx); err != nil {
		return err
	}
	return printJSON(map[string]any{"servers": len(rebuild.keys), "ratings": rebuild.rows, "ratings_sha256": hex.EncodeToString(digest.Sum(nil)), "writers_quiescent": true})
}
