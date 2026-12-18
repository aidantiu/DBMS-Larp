package main

import (
	"crypto/sha256"
	"encoding/csv"
	"encoding/json"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/aidantiu/DBMS-Larp/api/elo"
	"github.com/aidantiu/DBMS-Larp/seeder/internal/seedverify"
)

func calibrationFixture(t *testing.T) string {
	t.Helper()
	rows := [][]string{}
	for i, won := range []bool{true, true, false} {
		game := oeGame("LCK", "game"+strconv.Itoa(i), "2025-03-0"+strconv.Itoa(i+1)+" 08:00:00", "a", won)
		for _, r := range game {
			r[9] = []string{"1800", "2100", "1900"}[i]
		}
		rows = append(rows, game...)
	}
	return writeOE(t, rows)
}
func TestEmpiricalBlockPreservesTrajectoryStreaksAndDurations(t *testing.T) {
	d, err := loadOracle([]string{calibrationFixture(t)}, testStart, testEnd)
	if err != nil {
		t.Fatal(err)
	}
	g := &seed{real: d, r: rand.New(rand.NewPCG(7, 8)), servers: []server{{members: []int32{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}}}}
	e := newEmpiricalBootstrap(g)
	rating := map[int32]int{}
	var initial []int32
	for i := 0; i < 3; i++ {
		game, mapped := e.next(0)
		if len(mapped) != 10 || game.key != d.games[i].key || game.duration != []int{1800, 2100, 1900}[i] {
			t.Fatal("source block not copied chronologically")
		}
		if i == 0 {
			initial = append([]int32{}, mapped...)
		}
		for j, u := range mapped {
			if initial[j] != u {
				t.Fatal("roster changed inside a block")
			}
		}
		a, b := make([]int, 5), make([]int, 5)
		for j := 0; j < 5; j++ {
			a[j], b[j] = 1500, 1500
			if v, ok := rating[mapped[j]]; ok {
				a[j] = v
			}
			if v, ok := rating[mapped[j+5]]; ok {
				b[j] = v
			}
		}
		na, nb, err := elo.Apply(a, b, game.winner)
		if err != nil {
			t.Fatal(err)
		}
		for j := 0; j < 5; j++ {
			rating[mapped[j]], rating[mapped[j+5]] = na[j], nb[j]
		}
		e.observe(0, mapped, game.winner, game.duration)
	}
	for i, u := range initial {
		want := 1512
		if i >= 5 {
			want = 1488
		}
		if rating[u] != want {
			t.Fatalf("source Elo trajectory: got %d want %d", rating[u], want)
		}
	}
	h := e.players.summary()["histogram_win_length"].(map[string]int)
	if h["true:2"] != 5 || h["false:2"] != 5 {
		t.Fatalf("source player streaks not retained: %v", h)
	}
	for i := 0; i < 4; i++ {
		_, mapped := e.next(0)
		seen := map[int32]bool{}
		for _, u := range mapped {
			if u < 0 || u > 11 || seen[u] {
				t.Fatal("nonmember or duplicate participant")
			}
			seen[u] = true
		}
	}
	if e.started != 3 || e.completed != 2 || e.reused != 18 {
		t.Fatalf("block/reuse accounting: %+v", e)
	}
}

func csvRows(t *testing.T, dir, name string) [][]string {
	t.Helper()
	f, err := os.Open(filepath.Join(dir, name+".csv"))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	rows, err := csv.NewReader(f).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	return rows
}
func TestCalibratedSeedDeterminismAndCompleteReplay(t *testing.T) {
	path := calibrationFixture(t)
	cfg := config{seed: 7, users: 200, servers: 5, matches: 60, messages: 300, largestServer: 60, vocab: 500, minServer: 12, membershipSkew: .63, channelSkew: 1.1, vocabSkew: 1.07, start: testStart, end: testEnd, oracle: []string{path}}
	a, b := t.TempDir(), t.TempDir()
	cfg.out = a
	if err := run(cfg); err != nil {
		t.Fatal(err)
	}
	if err := run(cfg); err == nil {
		t.Fatal("existing seed output was overwritten")
	}
	cfg.out = b
	if err := run(cfg); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"users.csv", "servers.csv", "server_members.csv", "channels.csv", "messages.csv", "messages_raw.csv", "matches.csv", "matches_raw.csv", "match_players.csv", "player_ratings.csv", "player_stats_raw.csv", "CALIBRATION.json"} {
		x, err := os.ReadFile(filepath.Join(a, name))
		if err != nil {
			t.Fatal(err)
		}
		y, err := os.ReadFile(filepath.Join(b, name))
		if err != nil {
			t.Fatal(err)
		}
		if sha256.Sum256(x) != sha256.Sum256(y) {
			t.Fatal("nondeterministic " + name)
		}
	}
	state := map[string]int{}
	generated := 0
	for _, row := range csvRows(t, a, "matches_raw") {
		// Explicit field tags preserve the same wire contract as the API.
		var raw struct {
			Winner   int    `json:"winner"`
			Duration int    `json:"duration_seconds"`
			Source   string `json:"calibration_source_game_id"`
			Players  []struct {
				ID     string `json:"user_id"`
				Team   int    `json:"team"`
				Before int    `json:"mmr_before"`
				After  int    `json:"mmr_after"`
			} `json:"players"`
		}
		if err := json.Unmarshal([]byte(row[8]), &raw); err != nil {
			t.Fatal(err)
		}
		beforeA, beforeB := []int{}, []int{}
		seen := map[string]bool{}
		for _, p := range raw.Players {
			key := row[1] + ":" + p.ID
			v, ok := state[key]
			if !ok {
				v = 1500
			}
			if p.Before != v || seen[p.ID] {
				t.Fatal("unreplayed rating or duplicate player")
			}
			seen[p.ID] = true
			if p.Team == 1 {
				beforeA = append(beforeA, p.Before)
			} else {
				beforeB = append(beforeB, p.Before)
			}
		}
		na, nb, err := elo.Apply(beforeA, beforeB, raw.Winner)
		if err != nil {
			t.Fatal(err)
		}
		ia, ib := 0, 0
		for _, p := range raw.Players {
			want := 0
			if p.Team == 1 {
				want = na[ia]
				ia++
			} else {
				want = nb[ib]
				ib++
			}
			if p.After != want {
				t.Fatal("raw Elo result differs")
			}
			state[row[1]+":"+p.ID] = p.After
		}
		if row[5] == "true" {
			generated++
			if row[6] != "synthetic" || row[7] != "" || raw.Source == "" || raw.Duration <= 0 {
				t.Fatal("calibration lost synthetic provenance or duration")
			}
		}
	}
	if generated != 57 {
		t.Fatal("wrong synthetic volume")
	}
	for _, row := range csvRows(t, a, "player_ratings") {
		v, ok := state[row[0]+":"+row[1]]
		if !ok {
			v = 1500
		}
		if row[2] != strconv.Itoa(v) {
			t.Fatal("final rating not obtained by replay")
		}
	}
	proof, err := seedverify.Verify(a)
	if err != nil {
		t.Fatal(err)
	}
	if proof.ReferenceGames != 60 || proof.SyntheticGames != 57 || proof.Messages != 300 {
		t.Fatal("incomplete independent verification")
	}
	if proof.CalibratedGames != 57 {
		t.Fatal("empirical source references were not checked")
	}
	rowsForDuration := csvRows(t, a, "matches_raw")
	originalDuration := ""
	changedRow := -1
	for i, row := range rowsForDuration {
		if row[5] == "true" {
			var doc map[string]any
			if err = json.Unmarshal([]byte(row[8]), &doc); err != nil {
				t.Fatal(err)
			}
			originalDuration = row[8]
			doc["duration_seconds"] = doc["duration_seconds"].(float64) + 1
			b, err := json.Marshal(doc)
			if err != nil {
				t.Fatal(err)
			}
			rowsForDuration[i][8] = string(b)
			changedRow = i
			break
		}
	}
	rewriteCSV(t, filepath.Join(a, "matches_raw.csv"), rowsForDuration)
	if _, err = seedverify.Verify(a); err == nil || !strings.Contains(err.Error(), "duration") {
		t.Fatalf("tampered empirical duration accepted: %v", err)
	}
	rowsForDuration[changedRow][8] = originalDuration
	rewriteCSV(t, filepath.Join(a, "matches_raw.csv"), rowsForDuration)
	// A changed raw Elo result must fail, even when all CSVs remain parseable.
	path = filepath.Join(a, "matches_raw.csv")
	rows := csvRows(t, a, "matches_raw")
	var doc map[string]any
	if err = json.Unmarshal([]byte(rows[0][8]), &doc); err != nil {
		t.Fatal(err)
	}
	p := doc["players"].([]any)[0].(map[string]any)
	p["mmr_after"] = p["mmr_after"].(float64) + 1
	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	rows[0][8] = string(data)
	f, err := os.Create(path)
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
	if _, err = seedverify.Verify(a); err == nil {
		t.Fatal("tampered Elo accepted")
	}
}

func rewriteCSV(t *testing.T, path string, rows [][]string) {
	t.Helper()
	f, e := os.Create(path)
	if e != nil {
		t.Fatal(e)
	}
	w := csv.NewWriter(f)
	w.WriteAll(rows)
	if e = w.Error(); e != nil {
		t.Fatal(e)
	}
	if e = f.Close(); e != nil {
		t.Fatal(e)
	}
}
