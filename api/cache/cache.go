// Package cache provides a latest-page cache with singleflight deduplication.
// Used in Mode 3 (A13) to reduce database load under thundering herd conditions.
package cache

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
	"golang.org/x/sync/singleflight"
)

const (
	// DefaultTTL is the cache TTL for latest page results.
	DefaultTTL = 250 * time.Millisecond
	// KeyPrefix for all cache keys.
	KeyPrefix = "msg:"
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

// PageKey builds the singleflight/cache key for a messages page request.
// Format: msg:{mode}:{channelId}:{before}:{limit}
func PageKey(mode, channelID, before string, limit int) string {
	return fmt.Sprintf("%s%s:%s:%s:%d", KeyPrefix, mode, channelID, before, limit)
}

// ChannelPattern returns a pattern to match all keys for a channel.
// Used for cache invalidation on write.
func ChannelPattern(channelID string) string {
	return fmt.Sprintf("%s*:%s:*", KeyPrefix, channelID)
}

// GetOrFetch returns cached data or calls fetch() and caches the result.
// Concurrent identical requests share one fetch via singleflight.
// Returns (data, fromCache, error).
func (c *Cache) GetOrFetch(ctx context.Context, key string, fetch func() (any, error)) (any, bool, error) {
	if c == nil || c.rdb == nil {
		// Cache disabled, just fetch
		result, err := fetch()
		return result, false, err
	}

	// Try cache first
	cached, err := c.rdb.Get(ctx, key).Bytes()
	if err == nil {
		return cached, true, nil
	}
	if err != redis.Nil {
		log.Printf("cache get error: %v", err)
	}

	// Use singleflight to deduplicate concurrent fetches
	result, err, _ := c.flight.Do(key, func() (any, error) {
		// Double-check cache (another goroutine may have populated it)
		cached, err := c.rdb.Get(ctx, key).Bytes()
		if err == nil {
			return cached, nil
		}

		// Fetch from database
		data, err := fetch()
		if err != nil {
			return nil, err
		}

		// Cache the result
		jsonData, err := json.Marshal(data)
		if err != nil {
			return data, nil // Return data even if caching fails
		}

		if setErr := c.rdb.Set(ctx, key, jsonData, c.ttl).Err(); setErr != nil {
			log.Printf("cache set error: %v", setErr)
		}

		return jsonData, nil
	})

	if err != nil {
		return nil, false, err
	}

	return result, false, nil
}

// InvalidateChannel removes all cached pages for a channel.
// Called after a message is sent to that channel.
func (c *Cache) InvalidateChannel(ctx context.Context, channelID string) error {
	if c == nil || c.rdb == nil {
		return nil
	}

	pattern := ChannelPattern(channelID)

	// Use SCAN to find matching keys (safer than KEYS for production)
	var cursor uint64
	var keysDeleted int
	for {
		keys, nextCursor, err := c.rdb.Scan(ctx, cursor, pattern, 100).Result()
		if err != nil {
			return err
		}

		if len(keys) > 0 {
			if err := c.rdb.Del(ctx, keys...).Err(); err != nil {
				return err
			}
			keysDeleted += len(keys)
		}

		cursor = nextCursor
		if cursor == 0 {
			break
		}
	}

	if keysDeleted > 0 {
		log.Printf("cache: invalidated %d keys for channel %s", keysDeleted, channelID)
	}
	return nil
}

// mode3Steps are the ablation steps that use the cache (Mode 3).
var mode3Steps = map[string]bool{
	"A12": true,
	"A13": true,
}

// UsesCache returns true if the given step should use the latest-page cache.
func UsesCache(step string) bool {
	return mode3Steps[step]
}
