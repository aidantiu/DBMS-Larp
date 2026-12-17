// Package store hands handlers a database connection that matches the step:
// A0 opens a fresh connection per request (the baseline's connection cost);
// A1 onward borrow from one pgxpool.
package store

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DB is the subset of *pgx.Conn, *pgxpool.Conn and pgx.Tx the handlers use.
type DB interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Begin(ctx context.Context) (pgx.Tx, error)
}

// Store opens connections for a resolved step.
type Store struct {
	url  string
	pool *pgxpool.Pool
}

// Open connects the pool and checks the database is reachable.
func Open(ctx context.Context, url string) (*Store, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	if err := pool.Ping(pctx); err != nil {
		pool.Close()
		return nil, err
	}
	return &Store{url: url, pool: pool}, nil
}

// Close closes the pool.
func (s *Store) Close() { s.pool.Close() }

// Conn returns a connection for step and the function that gives it back.
func (s *Store) Conn(ctx context.Context, step string) (DB, func(), error) {
	if step == "A0" {
		c, err := pgx.Connect(ctx, s.url)
		if err != nil {
			return nil, nil, err
		}
		return c, func() { _ = c.Close(context.WithoutCancel(ctx)) }, nil
	}
	c, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, nil, err
	}
	return c, c.Release, nil
}
