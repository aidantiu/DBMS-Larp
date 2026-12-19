// Package redisenv resolves the Redis connection the same way for the seeder and its audit tool.
package redisenv

import (
	"errors"
	"os"

	"github.com/redis/go-redis/v9"
)

// Options reads REDIS_URL (redis://… form, may carry credentials) or, if unset,
// REDIS_ADDR (host:port, the variable the API and Host A compose file use).
func Options() (*redis.Options, error) {
	if url := os.Getenv("REDIS_URL"); url != "" {
		opts, err := redis.ParseURL(url)
		if err != nil {
			return nil, errors.New("invalid REDIS_URL (credentials omitted)")
		}
		return opts, nil
	}
	if addr := os.Getenv("REDIS_ADDR"); addr != "" {
		return &redis.Options{Addr: addr}, nil
	}
	return nil, errors.New("REDIS_URL or REDIS_ADDR is required")
}
