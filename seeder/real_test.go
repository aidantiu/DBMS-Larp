package main

import (
	"encoding/csv"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var (
	testStart = time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	testEnd   = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
)

// oeGame returns 12 Oracle's Elixir rows for one game: 10 players and 2 team rows.
// Players are "<prefix>1".."<prefix>10"; the first five play blue.
func oeGame(league, gameID, date, prefix string, blueWins bool) [][]string {
	var rows [][]string
	for i := 1; i <= 10; i++ {
		side, won := "Blue", blueWins
		if i > 5 {
			side, won = "Red", !blueWins
		}
		result := "0"
		if won {
			result = "1"
		}
		name := prefix + string(rune('0'+i%10))
		rows = append(rows, []string{"complete", gameID, league, date, side, []string{"top", "jng", "mid", "bot", "sup"}[(i-1)%5], name, "oe:player:" + name, result, "1900"})
	}
	rows = append(rows,
		[]string{"complete", gameID, league, date, "Blue", "team", "", "", "1", "1900"},
		[]string{"complete", gameID, league, date, "Red", "team", "", "", "0", "1900"})
	return rows
}

func writeOE(t *testing.T, rows [][]string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "oe.csv")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	w := csv.NewWriter(f)
	// Extra and reordered columns, plus a BOM, as in the real yearly files.
	_ = w.Write([]string{"\uFEFFdatacompleteness", "gameid", "league", "date", "side", "position", "playername", "playerid", "result", "gamelength"})
	_ = w.WriteAll(rows)
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestLoadOracleKeepsOnlyCompleteGames(t *testing.T) {
	var rows [][]string
	rows = append(rows, oeGame("LCK", "G1", "2025-03-01 08:00:00", "a", true)...)
	rows = append(rows, oeGame("LEC", "G1", "2025-03-02 18:00:00", "b", false)...) // same gameid, other league
	rows = append(rows, oeGame("LCK", "G2", "2025-03-03 08:00:00", "a", false)...)
	short := oeGame("LPL", "G3", "2025-03-04 08:00:00", "c", true)
	rows = append(rows, short[1:]...)                                             // one player missing
	rows = append(rows, oeGame("LCK", "G4", "2023-06-01 08:00:00", "a", true)...) // before the window
	tie := oeGame("LCK", "G5", "2025-03-05 08:00:00", "a", true)
	tie[9][8] = "1" // a red player also "won"
	rows = append(rows, tie...)

	d, err := loadOracle([]string{writeOE(t, rows)}, testStart, testEnd)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.games) != 3 || d.skipped != 2 || d.outRange != 1 {
		t.Fatalf("games=%d skipped=%d outRange=%d; want 3, 2, 1", len(d.games), d.skipped, d.outRange)
	}
	if len(d.leagues) != 2 || len(d.players) != 20 {
		t.Fatalf("leagues=%v players=%d; want LCK+LEC and 20", d.leagues, len(d.players))
	}
	for i := 1; i < len(d.games); i++ {
		if d.games[i].ms < d.games[i-1].ms {
			t.Fatal("games are not in date order")
		}
	}
	if g := d.games[0]; g.key != "LCK:2025:G1" || g.winner != 1 || d.games[1].winner != 2 {
		t.Fatalf("first games %+v / %+v: keys or winners wrong", g, d.games[1])
	}
	for li, m := range d.members {
		if len(m) != 10 {
			t.Fatalf("league %s has %d members; want 10", d.leagues[li], len(m))
		}
	}
}

func TestLoadOracleRejectsOtherFiles(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.csv")
	if err := os.WriteFile(path, []byte("a,b\n1,2\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := loadOracle([]string{path}, testStart, testEnd); err == nil || !strings.Contains(err.Error(), "missing column") {
		t.Fatalf("err = %v; want a missing-column error", err)
	}
}

// TestRunWithOracle runs a tiny seed and checks that real games, players and
// leagues land in the CSVs as non-synthetic rows with replayed ratings.
func TestRunWithOracle(t *testing.T) {
	var rows [][]string
	rows = append(rows, oeGame("LCK", "G1", "2025-03-01 08:00:00", "a", true)...)
	rows = append(rows, oeGame("LCK", "G2", "2025-03-03 08:00:00", "a", true)...)
	out := t.TempDir()
	cfg := config{seed: 7, out: out, users: 200, servers: 5, matches: 50, messages: 300,
		largestServer: 60, vocab: 500, minServer: 12, membershipSkew: 0.63, channelSkew: 1.1, vocabSkew: 1.07,
		start: testStart, end: testEnd, oracle: []string{writeOE(t, rows)}}
	if err := run(cfg); err != nil {
		t.Fatal(err)
	}
	read := func(name string) [][]string {
		f, err := os.Open(filepath.Join(out, name+".csv"))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		recs, err := csv.NewReader(f).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return recs
	}
	users, servers, matches := read("users"), read("servers"), read("matches")
	if len(users) != 200 || users[0][1] != "a1" || users[0][2] != "false" || users[10][2] != "true" {
		t.Fatalf("users: %d rows, first %v, eleventh %v", len(users), users[0], users[10])
	}
	if len(servers) != 5 || servers[0][1] != "LCK" || servers[0][2] != "false" || servers[1][2] != "true" {
		t.Fatalf("servers: %v", servers)
	}
	real := 0
	for _, m := range matches {
		if m[5] == "oracles_elixir" {
			real++
			if m[4] != "false" || !strings.HasPrefix(m[6], "LCK:2025:G") || m[1] != servers[0][0] {
				t.Fatalf("real match row %v", m)
			}
		} else if m[4] != "true" || m[6] != "" {
			t.Fatalf("synthetic match row %v", m)
		}
	}
	if len(matches) != 50 || real != 2 {
		t.Fatalf("matches=%d real=%d; want 50, 2", len(matches), real)
	}
	// Blue won both games: each blue player went 1500 -> up -> further up.
	for _, r := range read("player_ratings") {
		if r[0] == servers[0][0] {
			if r[3] != "false" {
				t.Fatalf("league rating marked synthetic: %v", r)
			}
			if r[1] == users[0][0] && r[2] <= "1500" {
				t.Fatalf("blue player a1 rating %s; want above 1500", r[2])
			}
		}
	}
}

func TestLoadOracleOverlappingFiles(t *testing.T) {
	g1 := oeGame("LCK", "G1", "2025-03-01 08:00:00", "a", true)
	g2 := oeGame("LCK", "G2", "2025-03-03 08:00:00", "a", false)
	first := writeOE(t, append(append([][]string{}, g1...), g2...))
	second := writeOE(t, g2) // G2 exported again in the next yearly file
	d, err := loadOracle([]string{first, second}, testStart, testEnd)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.games) != 2 || d.skipped != 0 {
		t.Fatalf("games=%d skipped=%d; want 2, 0", len(d.games), d.skipped)
	}

	conflict := oeGame("LCK", "G2", "2025-03-03 08:00:00", "a", false)
	conflict[0][6] = "z9" // a different player in the overlapping copy
	conflict[0][7] = "oe:player:z9"
	d, err = loadOracle([]string{first, writeOE(t, conflict)}, testStart, testEnd)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.games) != 1 || d.skipped != 1 {
		t.Fatalf("conflicting copy: games=%d skipped=%d; want 1, 1", len(d.games), d.skipped)
	}

	same := filepath.Dir(first) + "/./" + filepath.Base(first) // same file, different spelling
	if _, err := loadOracle([]string{first, same}, testStart, testEnd); err == nil || !strings.Contains(err.Error(), "listed twice") {
		t.Fatalf("err = %v; want listed-twice error", err)
	}
}
