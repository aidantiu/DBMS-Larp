package match

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func team(base int) []string {
	out := make([]string, 5)
	for i := range out {
		out[i] = "17890000000000001" + string(rune('0'+base)) + string(rune('0'+i))
	}
	return out
}

func TestValidate(t *testing.T) {
	ok := Request{ServerID: "1789000000000000001", Teams: [][]string{team(1), team(2)}, Winner: 1}
	p, err := ok.Validate()
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i < len(p.sorted); i++ {
		if p.sorted[i-1] >= p.sorted[i] {
			t.Fatalf("lock order not ascending: %v", p.sorted)
		}
	}

	dup := team(2)
	dup[4] = team(1)[0]
	bad := map[string]Request{
		"winner 0":           {ServerID: ok.ServerID, Teams: ok.Teams, Winner: 0},
		"winner 3":           {ServerID: ok.ServerID, Teams: ok.Teams, Winner: 3},
		"one team":           {ServerID: ok.ServerID, Teams: [][]string{team(1)}, Winner: 1},
		"four players":       {ServerID: ok.ServerID, Teams: [][]string{team(1)[:4], team(2)}, Winner: 1},
		"cross-team dup":     {ServerID: ok.ServerID, Teams: [][]string{team(1), dup}, Winner: 1},
		"leading zero":       {ServerID: "0123", Teams: ok.Teams, Winner: 1},
		"numeric overflow":   {ServerID: "9999999999999999999", Teams: ok.Teams, Winner: 1},
		"non-numeric player": {ServerID: ok.ServerID, Teams: [][]string{{"a", "b", "c", "d", "e"}, team(2)}, Winner: 1},
	}
	for name, r := range bad {
		if _, err := r.Validate(); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: got %v, want ErrInvalid", name, err)
		}
	}
}

func TestQueriesMatchFiles(t *testing.T) {
	dir := filepath.Join("..", "..", "db", "queries")
	if _, err := os.Stat(filepath.Join(dir, "manifest.json")); err != nil {
		t.Skip("db/queries not present yet (JC's SQL foundation is unmerged)")
	}
	for name, sql := range queryFiles {
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		if strings.TrimSpace(string(b)) != sql {
			t.Errorf("%s drifted from the Go copy in match/queries.go", name)
		}
	}
}
