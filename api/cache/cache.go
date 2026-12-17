// Package cache provides the Mode 3 (A13) latest-page cache with singleflight
// deduplication, to reduce database load under thundering herd conditions.
//
// Each channel has a generation counter in Redis. A cached page lives under a
// key that embeds the generation it was read at, and a committed write bumps
// the counter, so every later read misses and an in-flight read of the old
// generation can only store a page nobody asks for again.
package cache

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
)

const (
	// DefaultTTL is the cache TTL for latest page results.
	DefaultTTL = 250 * time.Millisecond
	// KeyPrefix for all cache keys.
	KeyPrefix = "msg:"
	// fetchTimeout bounds a shared fetch, which runs independently of the
	// request that happened to start it.
	fetchTimeout = 5 * time.Second
	// generationTTL lets idle channels' counters expire; the longest cached page
	// lives DefaultTTL, so a counter that is gone can only mean "no live pages".
	generationTTL = time.Minute
)

// Cache wraps Redis with singleflight to deduplicate concurrent identical requests.
type Cache struct {
	rdb    *redis.Client
	flight singleflight.Group
	ttl    time.Duration
}

// New creates a cache connected to Redis at addr.
// Returns nil if addr is empty (cache disabled).
func New(addr string) *Cache {
	if addr == "" {
		return nil
	}
	rdb := redis.NewClient(&redis.Options{
		Addr:         addr,
		DialTimeout:  2 * time.Second,
		ReadTimeout:  1 * time.Second,
		WriteTimeout: 1 * time.Second,
		PoolSize:     10,
	})
	return &Cache{
		rdb: rdb,
		ttl: DefaultTTL,
	}
}

// Close closes the Redis connection.
func (c *Cache) Close() error {
	if c == nil || c.rdb == nil {
		return nil
	}
	return c.rdb.Close()
}

// Ping tests the Redis connection.
func (c *Cache) Ping(ctx context.Context) error {
	if c == nil || c.rdb == nil {
		return nil
	}
	return c.rdb.Ping(ctx).Err()
}

// GenerationKey is the Redis key of a channel's generation counter.
func GenerationKey(channelID string) string {
	return fmt.Sprintf("%sgen:%s", KeyPrefix, channelID)
}

// PageKey builds the singleflight/cache key for a messages page request.
// Format: msg:page:{mode}:{channelId}:{generation}:{before}:{limit}
func PageKey(mode, channelID string, generation int64, before string, limit int) string {
	return fmt.Sprintf("%spage:%s:%s:%d:%s:%d", KeyPrefix, mode, channelID, generation, before, limit)
}

// Page returns the page for (mode, channel, before, limit). A hit is served from
// Redis. On a miss the first caller runs fetch and the identical requests that
// arrive meanwhile wait for its result (singleflight). Only the latest page
// (before == "") is stored. fetch must return the page's final bytes.
//
// The shared fetch runs on a context detached from every caller, so the first
// caller cancelling does not fail the callers merged behind it. Redis trouble
// degrades to a plain fetch. Returns (page, fromCache, error).
func (c *Cache) Page(ctx context.Context, mode, channelID, before string, limit int, fetch func(ctx context.Context) ([]byte, error)) ([]byte, bool, error) {
	if c == nil || c.rdb == nil {
		page, err := fetch(ctx)
		return page, false, err
	}

	gen, err := c.generation(ctx, channelID)
	if err != nil {
		log.Printf("cache: generation read: %v", err)
		page, err := fetch(ctx)
		return page, false, err
	}
	key := PageKey(mode, channelID, gen, before, limit)
	cacheable := before == ""

	if cacheable {
		switch page, err := c.rdb.Get(ctx, key).Bytes(); {
		case err == nil:
			return page, true, nil
		case !errors.Is(err, redis.Nil):
			log.Printf("cache: get: %v", err)
		}
	}

	ch := c.flight.DoChan(key, func() (any, error) {
		fctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), fetchTimeout)
		defer cancel()
		page, err := fetch(fctx)
		if err != nil {
			return nil, err
		}
		if cacheable {
			if err := c.rdb.Set(fctx, key, page, c.ttl).Err(); err != nil {
				log.Printf("cache: set: %v", err)
			}
		}
		return page, nil
	})
	select {
	case res := <-ch:
		if res.Err != nil {
			return nil, false, res.Err
		}
		return res.Val.([]byte), false, nil
	case <-ctx.Done():
		return nil, false, ctx.Err()
	}
}

// generation reads a channel's counter; a missing counter is generation 0.
func (c *Cache) generation(ctx context.Context, channelID string) (int64, error) {
	s, err := c.rdb.Get(ctx, GenerationKey(channelID)).Result()
	if errors.Is(err, redis.Nil) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return strconv.ParseInt(s, 10, 64)
}

// InvalidateChannel makes every cached page of a channel unreachable by bumping
// its generation. Call it after the write has committed.
func (c *Cache) InvalidateChannel(ctx context.Context, channelID string) error {
	if c == nil || c.rdb == nil {
		return nil
	}
	pipe := c.rdb.TxPipeline()
	pipe.Incr(ctx, GenerationKey(channelID))
	pipe.Expire(ctx, GenerationKey(channelID), generationTTL)
	_, err := pipe.Exec(ctx)
	return err
}

// UsesCache reports whether a step serves the latest page from the cache.
// A12 is Redis ranks only; the page cache starts at A13.
func UsesCache(step string) bool {
	return step == "A13"
}
