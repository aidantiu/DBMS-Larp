package main

import (
	"encoding/csv"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// Fabricated fixture: no downloaded source data or real player names in CI.
func fixture(t *testing.T, mutate func([][]string) [][]string) string {
	t.Helper()
	dir := t.TempDir()
	rows := [][]string{{"gameid", "year", "datacompleteness", "league", "date", "position", "playername", "playerid", "side", "teamname", "teamid", "result"}}
	for game := 0; game < 2; game++ {
		for i := 0; i < 10; i++ {
			side, team, result := "Blue", "fixture-a", "1"
			if i >= 5 {
				side, team, result = "Red", "fixture-b", "0"
			}
			name := "Fixture" + strconv.Itoa(i)
			if game == 1 && i == 0 {
				name = "RenamedFixture"
			}
			rows = append(rows, []string{"fixture-" + strconv.Itoa(game), "2024", "complete", "Fixture League", "2024-01-0" + strconv.Itoa(game+5) + " 12:00:00", []string{"top", "jng", "mid", "bot", "sup"}[i%5], name, "fixture-player-" + strconv.Itoa(i), side, team, team, result})
		}
	}
	if mutate != nil {
		rows = mutate(rows)
	}
	f, err := os.Create(filepath.Join(dir, "oracle.csv"))
	if err != nil {
		t.Fatal(err)
	}
	w := csv.NewWriter(f)
	w.WriteAll(rows)
	if err = w.Error(); err != nil {
		t.Fatal(err)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "players.json"), []byte(`{"cargoquery":[{"title":{"OverviewPage":"Fixture Player","ID":"Fixture0"}}]}`), 0600); err != nil {
		t.Fatal(err)
	}
	for name, source := range map[string]string{"oracle.csv": "oracles_elixir", "players.json": "leaguepedia"} {
		if err = registerSource(filepath.Join(dir, name), source, "https://example.invalid/fixture", "fabricated test fixture"); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}
func readCSV(t *testing.T, dir, name string) [][]string {
	t.Helper()
	f, e := os.Open(filepath.Join(dir, name+".csv"))
	if e != nil {
		t.Fatal(e)
	}
	defer func() { _ = f.Close() }()
	rows, e := csv.NewReader(f).ReadAll()
	if e != nil {
		t.Fatal(e)
	}
	return rows
}
func TestImportDeterminismAndReplay(t *testing.T) {
	raw := fixture(t, nil)
	a, b := filepath.Join(t.TempDir(), "a"), filepath.Join(t.TempDir(), "b")
	if e := importSources(raw, a, 42); e != nil {
		t.Fatal(e)
	}
	if e := importSources(raw, b, 42); e != nil {
		t.Fatal(e)
	}
	ea, e := verifyDataset(a)
	if e != nil {
		t.Fatal(e)
	}
	eb, e := verifyDataset(b)
	if e != nil {
		t.Fatal(e)
	}
	for _, name := range datasetTables {
		if ea.Tables[name] != eb.Tables[name] {
			t.Fatalf("nondeterministic %s", name)
		}
	}
	if ea.RealGames != 2 || ea.RealUsers != 10 || ea.Audit.AliasChanges != 1 || ea.Audit.ReferenceGames != 2 {
		t.Fatalf("audit: %+v", ea.Audit)
	}
	for i, row := range readCSV(t, a, "match_players")[:10] {
		want := "1516"
		if i >= 5 {
			want = "1484"
		}
		if row[3] != "1500" || row[4] != want {
			t.Fatalf("first match: %v", row)
		}
	}
	if e = importSources(raw, a, 42); e == nil {
		t.Fatal("overwrote existing dataset")
	}
	f, e := os.OpenFile(filepath.Join(a, "users.csv"), os.O_APPEND|os.O_WRONLY, 0600)
	if e != nil {
		t.Fatal(e)
	}
	_, e = f.WriteString("123,tampered,false\n")
	if e != nil {
		t.Fatal(e)
	}
	_ = f.Close()
	if _, e = verifyDataset(a); e == nil {
		t.Fatal("tampered CSV accepted")
	}
}
func TestImportExclusions(t *testing.T) {
	for _, tc := range []struct {
		name, reason string
		mutate       func([][]string) [][]string
	}{
		{"incomplete", "incomplete_source_game", func(r [][]string) [][]string { r[1][2] = "partial"; return r }},
		{"duplicate", "duplicate_player_or_role", func(r [][]string) [][]string { r[2][7] = r[1][7]; return r }},
		{"missing identity", "missing_stable_player_id", func(r [][]string) [][]string { r[2][7] = ""; return r }},
		{"old date", "date_outside_snowflake_range", func(r [][]string) [][]string {
			for i := 1; i <= 10; i++ {
				r[i][4] = "2014-01-05 12:00:00"
			}
			return r
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			raw := fixture(t, tc.mutate)
			out := filepath.Join(t.TempDir(), "import")
			if e := importSources(raw, out, 42); e != nil {
				t.Fatal(e)
			}
			e, err := verifyDataset(out)
			if err != nil {
				t.Fatal(err)
			}
			if e.RealGames != 1 || e.Audit.Rejected[tc.reason] != 1 {
				t.Fatalf("audit: %+v", e.Audit)
			}
		})
	}
}
func TestSourceTamperAndAPIError(t *testing.T) {
	raw := fixture(t, nil)
	path := filepath.Join(raw, "players.json")
	if e := os.WriteFile(path, []byte(`{"error":{"code":"ratelimited"}}`), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e := readSources(raw); e == nil {
		t.Fatal("source checksum mismatch accepted")
	}
	if _, _, e := readLeaguepedia(raw, []sourceEntry{{Source: "leaguepedia", File: "players.json"}}); e == nil {
		t.Fatal("API error treated as source data")
	}
}
func TestComposeTargetsAndProvenance(t *testing.T) {
	raw := fixture(t, nil)
	real := filepath.Join(t.TempDir(), "real")
	out := filepath.Join(t.TempDir(), "mixed")
	if e := importSources(raw, real, 42); e != nil {
		t.Fatal(e)
	}
	if e := composeDataset(real, out, 42, 0.002); e != nil {
		t.Fatal(e)
	}
	e, err := verifyDataset(out)
	if err != nil {
		t.Fatal(err)
	}
	if e.Tables["users"].Rows != 200 || e.Tables["servers"].Rows != 2 || e.Tables["matches"].Rows != 1000 || e.Tables["messages"].Rows != 8000 {
		t.Fatalf("wrong totals: %+v", e.Tables)
	}
	ids := map[string]bool{}
	realCount := 0
	for _, row := range readCSV(t, out, "matches") {
		if ids[row[0]] {
			t.Fatal("colliding match IDs")
		}
		ids[row[0]] = true
		if row[4] == "false" {
			realCount++
			if row[5] != "oracles_elixir" || !strings.HasPrefix(row[6], "oe:2024:fixture-") {
				t.Fatalf("real provenance: %v", row)
			}
		} else if row[5] != "synthetic" || row[6] != "" {
			t.Fatalf("synthetic provenance: %v", row)
		}
	}
	if realCount != 2 {
		t.Fatal("lost source games")
	}
}
func TestAmbiguousLeaguepediaHandle(t *testing.T) {
	dir := t.TempDir()
	data := map[string]any{"cargoquery": []any{map[string]any{"title": map[string]string{"OverviewPage": "A", "ID": "same"}}, map[string]any{"title": map[string]string{"OverviewPage": "B", "ID": "SAME"}}, map[string]any{"title": map[string]string{"OverviewPage": "A", "ID": "same"}}}}
	b, e := json.Marshal(data)
	if e != nil {
		t.Fatal(e)
	}
	if e = os.WriteFile(filepath.Join(dir, "players.json"), b, 0600); e != nil {
		t.Fatal(e)
	}
	aliases, n, e := readLeaguepedia(dir, []sourceEntry{{Source: "leaguepedia", File: "players.json"}})
	if e != nil {
		t.Fatal(e)
	}
	if n != 3 || aliases["same"] != "" {
		t.Fatal("ambiguous handle merged")
	}
}

func TestMissingOracleIDReusesKnownPageIdentity(t *testing.T) {
	raw := fixture(t, func(rows [][]string) [][]string {
		rows[1][7] = "" // Missing in the first game; known in the second.
		rows[11][6] = "Fixture0"
		return rows
	})
	out := filepath.Join(t.TempDir(), "real")
	if err := importSources(raw, out, 42); err != nil {
		t.Fatal(err)
	}
	e, err := verifyDataset(out)
	if err != nil {
		t.Fatal(err)
	}
	if e.RealUsers != 10 || e.RealGames != 2 || e.Audit.LeaguepediaFallbacks != 1 {
		t.Fatalf("player split across source IDs: %+v", e.Audit)
	}
}
