// Package explain serves POST /explain: EXPLAIN (ANALYZE, BUFFERS) of an
// allowlisted named query, with bound parameters, inside a rolled-back transaction.
package explain

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// Registry is the allowlist loaded from JC's query manifest (db/queries/manifest.json).
type Registry struct {
	queries map[string]query
}

type query struct {
	params []string          // parameter types in positional order
	sqlFor map[string]string // step -> SQL text of the variant for that step
}

type manifest struct {
	Version int `json:"version"`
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

var (
	queryName = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)
	sqlFile   = regexp.MustCompile(`^[a-z][a-z0-9_]*\.sql$`)
)

var supportedTypes = map[string]bool{
	"smallint": true, "integer": true, "bigint": true, "bigint[]": true,
	"boolean": true, "text": true, "timestamptz": true, "jsonb": true,
}

// LoadRegistry reads manifest.json and its SQL files from dir.
// A missing manifest yields an empty registry, so every query name is unknown.
func LoadRegistry(dir string) (*Registry, error) {
	r := &Registry{queries: map[string]query{}}
	if dir == "" {
		return r, nil
	}
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json")) // #nosec G304 -- operator-configured QUERY_DIR
	if errors.Is(err, fs.ErrNotExist) {
		return r, nil
	}
	if err != nil {
		return nil, err
	}
	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("explain: manifest: %w", err)
	}
	if m.Version != 1 {
		return nil, fmt.Errorf("explain: manifest version %d unsupported", m.Version)
	}
	for _, q := range m.Queries {
		if !queryName.MatchString(q.Name) {
			return nil, fmt.Errorf("explain: invalid query name %q", q.Name)
		}
		if _, dup := r.queries[q.Name]; dup {
			return nil, fmt.Errorf("explain: duplicate query %q", q.Name)
		}
		entry := query{sqlFor: map[string]string{}}
		for _, p := range q.Parameters {
			if !supportedTypes[p.Type] {
				return nil, fmt.Errorf("explain: %s: unsupported parameter type %q", q.Name, p.Type)
			}
			entry.params = append(entry.params, p.Type)
		}
		for _, v := range q.Variants {
			if !sqlFile.MatchString(v.File) {
				return nil, fmt.Errorf("explain: %s: invalid file %q", q.Name, v.File)
			}
			text, err := os.ReadFile(filepath.Join(dir, v.File)) // #nosec G304 -- file name validated above
			if err != nil {
				return nil, err
			}
			stmt := strings.TrimSpace(string(text))
			stmt = strings.TrimSpace(strings.TrimSuffix(stmt, ";"))
			for _, step := range v.Steps {
				if _, dup := entry.sqlFor[step]; dup {
					return nil, fmt.Errorf("explain: %s: two variants for step %s", q.Name, step)
				}
				entry.sqlFor[step] = stmt
			}
		}
		r.queries[q.Name] = entry
	}
	return r, nil
}

// Len reports how many named queries are allowlisted.
func (r *Registry) Len() int { return len(r.queries) }

var (
	errUnknownQuery = errors.New("unknown query")
	errNoVariant    = errors.New("query has no variant for this step")
)

// resolve returns the SQL for name at step and the decoded positional arguments.
func (r *Registry) resolve(name, step string, params []json.RawMessage) (string, []any, error) {
	q, ok := r.queries[name]
	if !ok {
		return "", nil, errUnknownQuery
	}
	stmt, ok := q.sqlFor[step]
	if !ok {
		return "", nil, errNoVariant
	}
	if len(params) != len(q.params) {
		return "", nil, fmt.Errorf("%s takes %d params, got %d", name, len(q.params), len(params))
	}
	args := make([]any, len(params))
	for i, raw := range params {
		v, err := decodeParam(q.params[i], raw)
		if err != nil {
			return "", nil, fmt.Errorf("param %d (%s): %w", i+1, q.params[i], err)
		}
		args[i] = v
	}
	return stmt, args, nil
}

func decodeParam(typ string, raw json.RawMessage) (any, error) {
	switch typ {
	case "smallint":
		return decodeInt(raw, math.MinInt16, math.MaxInt16)
	case "integer":
		return decodeInt(raw, math.MinInt32, math.MaxInt32)
	case "bigint":
		return decodeInt(raw, math.MinInt64, math.MaxInt64)
	case "bigint[]":
		var items []json.RawMessage
		if err := json.Unmarshal(raw, &items); err != nil || items == nil {
			return nil, errors.New("want an array")
		}
		out := make([]int64, len(items))
		for i, it := range items {
			v, err := decodeInt(it, math.MinInt64, math.MaxInt64)
			if err != nil {
				return nil, fmt.Errorf("item %d: %w", i, err)
			}
			out[i] = v
		}
		return out, nil
	case "boolean":
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return nil, errors.New("want true or false")
		}
		return b, nil
	case "text":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return nil, errors.New("want a string")
		}
		return s, nil
	case "timestamptz":
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return nil, errors.New("want an RFC 3339 string")
		}
		t, err := time.Parse(time.RFC3339Nano, s)
		if err != nil {
			return nil, errors.New("want an RFC 3339 string")
		}
		return t, nil
	case "jsonb":
		if !json.Valid(raw) {
			return nil, errors.New("want JSON")
		}
		return string(raw), nil
	}
	return nil, fmt.Errorf("unsupported type %s", typ)
}

// decodeInt accepts a JSON integer or a decimal string (IDs travel as strings).
func decodeInt(raw json.RawMessage, lo, hi int64) (int64, error) {
	text := string(raw)
	var s string
	if json.Unmarshal(raw, &s) == nil {
		text = s
	}
	v, err := strconv.ParseInt(text, 10, 64)
	if err != nil || v < lo || v > hi {
		return 0, fmt.Errorf("want an integer in [%d, %d]", lo, hi)
	}
	return v, nil
}
