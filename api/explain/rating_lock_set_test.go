package explain

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"testing"
)

var ratingWrite = regexp.MustCompile(`(?is)\b(update\s+player_ratings|insert\s+into\s+player_ratings|delete\s+from\s+player_ratings|merge\s+into\s+player_ratings|for\s+(no\s+key\s+)?update\b)`)

// Every manifest query that writes or row-locks player_ratings must take the
// A11 server lock, otherwise its EXPLAIN fails with 55000 at A11.
func TestRatingWritersAreInLockSet(t *testing.T) {
	dir := filepath.Join("..", "..", "db", "queries")
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var m manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	for _, q := range m.Queries {
		writes := false
		for _, v := range q.Variants {
			sql, err := os.ReadFile(filepath.Join(dir, v.File))
			if err != nil {
				t.Fatal(err)
			}
			if ratingWrite.Match(sql) && regexp.MustCompile(`(?i)player_ratings`).Match(sql) {
				writes = true
			}
		}
		if writes && !ratingWriteQueries[q.Name] {
			t.Errorf("%s writes or locks player_ratings but is not in ratingWriteQueries", q.Name)
		}
	}
	for name := range ratingWriteQueries {
		found := false
		for _, q := range m.Queries {
			found = found || q.Name == name
		}
		if !found {
			t.Errorf("ratingWriteQueries has %s which is not in the manifest", name)
		}
	}
}
