package main

import (
	"cmp"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Oracle's Elixir match data: one CSV row per player per game plus two team
// rows ("position" = "team"). Columns are found by header name, so yearly
// files with extra or reordered columns load unchanged.
var oeColumns = []string{"gameid", "league", "date", "side", "position", "playername", "playerid", "result"}

type realPlayer struct {
	key, name string
	last      int64 // ms of the game the name was taken from
}

type realGame struct {
	key       string // league + ":" + gameid; gameid alone is not unique across leagues
	gameID    string
	league    int32
	ms        int64
	blue, red [5]int32 // player indexes
	winner    int      // 1 = blue, 2 = red
}

// realData is the normalized Oracle's Elixir import: leagues become servers,
// players users and games matches.
type realData struct {
	leagues  []string
	players  []realPlayer
	games    []realGame
	members  [][]int32 // per league: sorted player indexes that played there
	skipped  int       // games dropped as incomplete or inconsistent
	outRange int       // games outside the seed's time window
}

type oeRow struct {
	side, key, name string
	won             bool
}

// loadOracle reads the given CSVs and keeps only complete games: exactly five
// distinct players per side, one winning side, inside [start, end).
func loadOracle(paths []string, start, end time.Time) (*realData, error) {
	type pending struct {
		league, gameID string
		ms             int64
		rows           []oeRow
		bad            bool
	}
	byKey := map[string]*pending{}
	for _, path := range paths {
		if err := readOracleFile(path, func(rec map[string]string) error {
			if strings.EqualFold(rec["position"], "team") {
				return nil
			}
			league, gameID := strings.TrimSpace(rec["league"]), strings.TrimSpace(rec["gameid"])
			if league == "" || gameID == "" {
				return nil
			}
			key := league + ":" + gameID
			p := byKey[key]
			if p == nil {
				p = &pending{league: league, gameID: gameID}
				when, err := time.Parse("2006-01-02 15:04:05", strings.TrimSpace(rec["date"]))
				if err != nil {
					p.bad = true
				} else {
					p.ms = when.UTC().UnixMilli()
				}
				byKey[key] = p
			}
			name := strings.TrimSpace(rec["playername"])
			pkey := strings.TrimSpace(rec["playerid"])
			if pkey == "" && name != "" {
				pkey = "name:" + name // Leaguepedia-style handle when the ID is missing
			}
			side := strings.ToLower(strings.TrimSpace(rec["side"]))
			result := strings.TrimSpace(rec["result"])
			if pkey == "" || name == "" || (side != "blue" && side != "red") || (result != "0" && result != "1") {
				p.bad = true
				return nil
			}
			if len(name) > 64 {
				name = name[:64]
			}
			p.rows = append(p.rows, oeRow{side: side, key: pkey, name: name, won: result == "1"})
			return nil
		}); err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
	}

	d := &realData{}
	keys := make([]string, 0, len(byKey))
	for k := range byKey {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	leagueIdx := map[string]int32{}
	playerIdx := map[string]int32{}
	lo, hi := start.UnixMilli(), end.UnixMilli()
	for _, k := range keys {
		p := byKey[k]
		blue, red, winner, ok := sides(p.rows)
		if p.bad || !ok {
			d.skipped++
			continue
		}
		if p.ms < lo || p.ms >= hi {
			d.outRange++
			continue
		}
		li, seen := leagueIdx[p.league]
		if !seen {
			li = int32(len(d.leagues))
			leagueIdx[p.league] = li
			d.leagues = append(d.leagues, p.league)
		}
		g := realGame{key: k, gameID: p.gameID, league: li, ms: p.ms, winner: winner}
		for i, r := range append(blue, red...) {
			pi, seen := playerIdx[r.key]
			if !seen {
				pi = int32(len(d.players))
				playerIdx[r.key] = pi
				d.players = append(d.players, realPlayer{key: r.key, name: r.name, last: p.ms})
			} else if p.ms > d.players[pi].last {
				d.players[pi].name, d.players[pi].last = r.name, p.ms // latest public handle wins
			}
			if i < 5 {
				g.blue[i] = pi
			} else {
				g.red[i-5] = pi
			}
		}
		d.games = append(d.games, g)
	}
	slices.SortStableFunc(d.games, func(a, b realGame) int { return cmp.Compare(a.ms, b.ms) })
	d.members = make([][]int32, len(d.leagues))
	for _, g := range d.games {
		d.members[g.league] = append(d.members[g.league], g.blue[:]...)
		d.members[g.league] = append(d.members[g.league], g.red[:]...)
	}
	for i := range d.members {
		slices.Sort(d.members[i])
		d.members[i] = slices.Compact(d.members[i])
	}
	return d, nil
}

// sides splits a game's player rows; ok is false unless each side has five
// distinct players and exactly one side won.
func sides(rows []oeRow) (blue, red []oeRow, winner int, ok bool) {
	seen := map[string]bool{}
	for _, r := range rows {
		if seen[r.key] {
			return nil, nil, 0, false
		}
		seen[r.key] = true
		if r.side == "blue" {
			blue = append(blue, r)
		} else {
			red = append(red, r)
		}
	}
	if len(blue) != 5 || len(red) != 5 {
		return nil, nil, 0, false
	}
	for _, side := range [][]oeRow{blue, red} {
		for _, r := range side[1:] {
			if r.won != side[0].won {
				return nil, nil, 0, false
			}
		}
	}
	if blue[0].won == red[0].won {
		return nil, nil, 0, false
	}
	if blue[0].won {
		return blue, red, 1, true
	}
	return blue, red, 2, true
}

func readOracleFile(path string, fn func(map[string]string) error) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	r := csv.NewReader(f)
	r.ReuseRecord = true
	r.FieldsPerRecord = -1
	header, err := r.Read()
	if err != nil {
		return fmt.Errorf("reading header: %w", err)
	}
	col := map[string]int{}
	for i, h := range header {
		col[strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\uFEFF")))] = i
	}
	for _, name := range oeColumns {
		if _, ok := col[name]; !ok {
			return fmt.Errorf("missing column %q (not an Oracle's Elixir match data file?)", name)
		}
	}
	rec := make(map[string]string, len(oeColumns))
	for line := 2; ; line++ {
		row, err := r.Read()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return fmt.Errorf("line %d: %w", line, err)
		}
		for _, name := range oeColumns {
			if i := col[name]; i < len(row) {
				rec[name] = row[i]
			} else {
				rec[name] = ""
			}
		}
		if err := fn(rec); err != nil {
			return fmt.Errorf("line %d: %w", line, err)
		}
	}
}

func (d *realData) summary() string {
	return "oracle: " + strconv.Itoa(len(d.games)) + " games, " + strconv.Itoa(len(d.players)) + " players, " +
		strconv.Itoa(len(d.leagues)) + " leagues; skipped " + strconv.Itoa(d.skipped) + " incomplete, " +
		strconv.Itoa(d.outRange) + " outside the seed window"
}
