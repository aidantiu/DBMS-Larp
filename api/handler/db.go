package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/aidantiu/DBMS-Larp/api/store"
)

// Queries resolves JC's named queries (db/queries/manifest.json) to the SQL
// variant of a step. Connections come from the caller, so A0 keeps its
// per-request connection and later steps borrow from the pool.
type Queries struct {
	sqlFor map[string]map[string]string // name -> step -> SQL
}

type manifest struct {
	Queries []struct {
		Name     string `json:"name"`
		Variants []struct {
			File  string   `json:"file"`
			Steps []string `json:"steps"`
		} `json:"variants"`
	} `json:"queries"`
}

// LoadQueries reads manifest.json and the SQL files it names from dir.
func LoadQueries(dir string) (*Queries, error) {
	if dir == "" {
		return nil, fmt.Errorf("messaging: QUERY_DIR is required when DATABASE_URL is set")
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json")) // #nosec G304 -- operator-configured QUERY_DIR
	if err != nil {
		return nil, fmt.Errorf("messaging: %w", err)
	}
	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("messaging: manifest: %w", err)
	}
	q := &Queries{sqlFor: make(map[string]map[string]string, len(m.Queries))}
	for _, entry := range m.Queries {
		steps := make(map[string]string)
		for _, v := range entry.Variants {
			text, err := os.ReadFile(filepath.Join(dir, v.File)) // #nosec G304 -- file named by manifest.json
			if err != nil {
				return nil, fmt.Errorf("messaging: %w", err)
			}
			stmt := strings.TrimSuffix(strings.TrimSpace(string(text)), ";")
			for _, step := range v.Steps {
				steps[step] = stmt
			}
		}
		q.sqlFor[entry.Name] = steps
	}
	return q, nil
}

// sqlStep picks the SQL variant for a step. The registry stops at A11 (Mode 2);
// the Mode 3 steps A12 and A13 run Mode 2's SQL and add Redis on top.
func sqlStep(step string) string {
	if step == "A12" || step == "A13" {
		return "A11"
	}
	return step
}

// SQL returns the SQL of a named query at a step.
func (q *Queries) SQL(name, step string) (string, error) {
	sql, ok := q.sqlFor[name][sqlStep(step)]
	if !ok {
		return "", fmt.Errorf("no query %q for step %s", name, step)
	}
	return sql, nil
}

// Query runs a named query on db.
func (q *Queries) Query(ctx context.Context, db store.DB, name, step string, args ...any) (pgx.Rows, error) {
	sql, err := q.SQL(name, step)
	if err != nil {
		return nil, err
	}
	return db.Query(ctx, sql, args...)
}

// QueryRow runs a named query on db and returns its first row.
func (q *Queries) QueryRow(ctx context.Context, db store.DB, name, step string, args ...any) pgx.Row {
	sql, err := q.SQL(name, step)
	if err != nil {
		return errRow{err}
	}
	return db.QueryRow(ctx, sql, args...)
}

// errRow reports a query-resolution failure through the usual Scan path.
type errRow struct{ err error }

func (r errRow) Scan(...any) error { return r.err }
