package main

import (
	"encoding/csv"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

func TestSourceYearCanDifferFromCalendarYear(t *testing.T) {
	path := writeOE(t, oeGame("LCK", "year", "2024-01-05 08:00:00", "a", true))
	f, e := os.Open(path)
	if e != nil {
		t.Fatal(e)
	}
	rows, e := csv.NewReader(f).ReadAll()
	_ = f.Close()
	if e != nil {
		t.Fatal(e)
	}
	rows[0] = append(rows[0], "year")
	for i := 1; i < len(rows); i++ {
		rows[i] = append(rows[i], "2023")
	}
	rewriteCSV(t, path, rows)
	d, e := loadOracle([]string{path}, testStart, testEnd)
	if e != nil {
		t.Fatal(e)
	}
	if len(d.games) != 1 || d.games[0].key != "LCK:2023:year" || d.sourceYearDifferences != 1 {
		t.Fatal("source season year was confused with timestamp calendar year")
	}
}

func TestOracleRejectsIncompleteAndUnstableIdentities(t *testing.T) {
	for _, tc := range []struct {
		name   string
		change func([][]string)
	}{
		{"partial", func(r [][]string) { r[0][0] = "partial" }},
		{"missing ID", func(r [][]string) { r[0][7] = "" }},
		{"duplicate role", func(r [][]string) { r[1][5] = r[0][5] }},
		{"different timestamp", func(r [][]string) { r[1][3] = "2025-03-01 08:00:01" }},
		{"different duration", func(r [][]string) { r[1][9] = "1800" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			bad := oeGame("LCK", "bad", "2025-03-01 08:00:00", "b", true)
			tc.change(bad)
			rows := append(oeGame("LCK", "good", "2025-03-02 08:00:00", "a", true), bad...)
			d, e := loadOracle([]string{writeOE(t, rows)}, testStart, testEnd)
			if e != nil {
				t.Fatal(e)
			}
			if len(d.games) != 1 || d.skipped != 1 {
				t.Fatalf("accepted bad source: %+v", d)
			}
		})
	}
}
func TestOracleIdentityAcrossNamesYearsAndRowOrder(t *testing.T) {
	a := oeGame("LCK", "same", "2024-03-01 08:00:00", "a", true)
	b := oeGame("LCK", "same", "2025-03-01 08:00:00", "a", false)
	b[0][6] = strings.Repeat("界", 80)
	rows := append(a, b...)
	d, e := loadOracle([]string{writeOE(t, rows)}, testStart, testEnd)
	if e != nil {
		t.Fatal(e)
	}
	if len(d.games) != 2 || len(d.players) != 10 || d.aliasChanges != 1 {
		t.Fatal("same player split or cross-year game lost")
	}
	for _, p := range d.players {
		if !utf8.ValidString(p.name) || utf8.RuneCountInString(p.name) > 64 {
			t.Fatal("invalid Unicode display name")
		}
	}
	for i, j := 0, len(rows)-1; i < j; i, j = i+1, j-1 {
		rows[i], rows[j] = rows[j], rows[i]
	}
	other, e := loadOracle([]string{writeOE(t, rows)}, testStart, testEnd)
	if e != nil {
		t.Fatal(e)
	}
	for i, g := range d.games {
		if g != other.games[i] {
			t.Fatal("row order changed source game mapping")
		}
	}
	for i, p := range d.players {
		if p.key != other.players[i].key || p.name != other.players[i].name {
			t.Fatal("row order changed identity mapping")
		}
	}
}
func TestLeaguepediaFallbackReusesKnownID(t *testing.T) {
	a := oeGame("LCK", "a", "2025-03-01 08:00:00", "a", true)
	b := oeGame("LCK", "b", "2025-03-02 08:00:00", "a", false)
	a[0][7] = ""
	page := filepath.Join(t.TempDir(), "players.json")
	if e := os.WriteFile(page, []byte(`{"cargoquery":[{"title":{"OverviewPage":"Fixture Page","ID":"a1"}}]}`), 0600); e != nil {
		t.Fatal(e)
	}
	d, e := loadOracleWithPages([]string{writeOE(t, append(a, b...))}, testStart, testEnd, []string{page})
	if e != nil {
		t.Fatal(e)
	}
	if len(d.games) != 2 || len(d.players) != 10 || d.fallbackRows != 1 {
		t.Fatal("fallback split the known source player")
	}
	if e = os.WriteFile(page, []byte(`{"error":{"code":"ratelimited"}}`), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = loadOracleWithPages(nil, testStart, testEnd, []string{page}); e == nil {
		t.Fatal("API error accepted as identities")
	}
}
func TestAmbiguousPageCannotIdentifyMissingPlayer(t *testing.T) {
	rows := oeGame("LCK", "a", "2025-03-01 08:00:00", "a", true)
	rows[0][7] = ""
	path := filepath.Join(t.TempDir(), "players.json")
	if e := os.WriteFile(path, []byte(`{"cargoquery":[{"title":{"OverviewPage":"One","ID":"a1"}},{"title":{"OverviewPage":"Two","ID":"A1"}}]}`), 0600); e != nil {
		t.Fatal(e)
	}
	d, e := loadOracleWithPages([]string{writeOE(t, rows)}, testStart, testEnd, []string{path})
	if e != nil {
		t.Fatal(e)
	}
	if len(d.games) != 0 || d.skipped != 1 {
		t.Fatal("ambiguous handle accepted")
	}
}
