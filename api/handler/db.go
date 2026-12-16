// Package handler provides HTTP handlers for the messaging API.
package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DB wraps a pgxpool.Pool with mode-aware query resolution.
type DB struct {
	pool    *pgxpool.Pool
	queries map[string]query // name -> query definition
}

type query struct {
	params []string          // parameter types
	sqlFor map[string]string // step -> SQL
}

type manifest struct {
	Queries []struct {
		Name       string `json:"name"`
		Parameters []struct {
			Name string `json:"name"`
			Type string `json:"type"`
		} `json:"parameters"`
		Variants []struct {
			File  string   `json:"file"`
			Steps []string `json:"steps"`
		} `json:"variants"`
	} `json:"queries"`
}

// NewDB connects to the database and loads query definitions from queryDir.
func NewDB(ctx context.Context, databaseURL, queryDir string) (*DB, error) {
	if databaseURL == "" {
		return nil, nil // No database configured
	}

	cfg, err := pgxpool.ParseConfig(databaseURL)
	if err != nil {
		return nil, err
	}
	cfg.ConnConfig.RuntimeParams["application_name"] = "dbms-api"

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}

	db := &DB{pool: pool, queries: make(map[string]query)}
	if err := db.loadQueries(queryDir); err != nil {
		pool.Close()
		return nil, err
	}

	return db, nil
}

// loadQueries reads manifest.json and SQL files from dir.
func (db *DB) loadQueries(dir string) error {
	if dir == "" {
		return nil
	}

	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json")) // #nosec G304 -- operator-configured QUERY_DIR
	if err != nil {
		if _, ok := err.(*fs.PathError); ok {
			return nil // No manifest, queries stay empty
		}
		return err
	}

	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return fmt.Errorf("manifest: %w", err)
	}

	for _, q := range m.Queries {
		entry := query{sqlFor: make(map[string]string)}
		for _, p := range q.Parameters {
			entry.params = append(entry.params, p.Type)
		}
		for _, v := range q.Variants {
			text, err := os.ReadFile(filepath.Join(dir, v.File)) // #nosec G304 -- file from manifest.json
			if err != nil {
				return err
			}
			stmt := strings.TrimSpace(string(text))
			stmt = strings.TrimSuffix(stmt, ";")
			for _, step := range v.Steps {
				entry.sqlFor[step] = stmt
			}
		}
		db.queries[q.Name] = entry
	}

	return nil
}

// Close releases the connection pool.
func (db *DB) Close() {
	if db != nil && db.pool != nil {
		db.pool.Close()
	}
}

// Pool returns the underlying pgxpool for direct access when needed.
func (db *DB) Pool() *pgxpool.Pool {
	return db.pool
}

// QuerySQL returns the SQL for a named query at the given step.
func (db *DB) QuerySQL(name, step string) (string, bool) {
	q, ok := db.queries[name]
	if !ok {
		return "", false
	}
	sql, ok := q.sqlFor[step]
	return sql, ok
}

// Query executes a named query with mode-aware SQL selection.
func (db *DB) Query(ctx context.Context, name, step string, args ...any) (pgx.Rows, error) {
	sql, ok := db.QuerySQL(name, step)
	if !ok {
		return nil, fmt.Errorf("no query %q for step %s", name, step)
	}
	return db.pool.Query(ctx, sql, args...)
}

// QueryRow executes a named query expecting exactly one row.
func (db *DB) QueryRow(ctx context.Context, name, step string, args ...any) (pgx.Row, error) {
	sql, ok := db.QuerySQL(name, step)
	if !ok {
		return nil, fmt.Errorf("no query %q for step %s", name, step)
	}
	return db.pool.QueryRow(ctx, sql, args...), nil
}

// Exec executes a named query that doesn't return rows.
func (db *DB) Exec(ctx context.Context, name, step string, args ...any) error {
	sql, ok := db.QuerySQL(name, step)
	if !ok {
		return fmt.Errorf("no query %q for step %s", name, step)
	}
	_, err := db.pool.Exec(ctx, sql, args...)
	return err
}
