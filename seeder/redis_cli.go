package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"os"

	"github.com/jackc/pgx/v5"
)

func redisCommand(args []string) error {
	fs := flag.NewFlagSet("redis-sync", flag.ContinueOnError)
	quiet := fs.Bool("quiescent", false, "confirm API/rating writers are stopped for the rebuild")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if !*quiet {
		return errors.New("redis-sync requires --quiescent; stop rating writers first")
	}
	return redisSync()
}
func printJSON(value any) error { return json.NewEncoder(os.Stdout).Encode(value) }
func databaseConnection(ctx context.Context) (*pgx.Conn, error) {
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		return nil, errors.New("DATABASE_URL is required")
	}
	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		return nil, errors.New("database connection failed (check DATABASE_URL; credentials omitted)")
	}
	return conn, nil
}
