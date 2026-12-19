package main

import (
	"cmp"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Oracle's Elixir match data: one CSV row per player per game plus two team
// rows ("position" = "team"). Columns are found by header name, so yearly
// files with extra or reordered columns load unchanged.
var oeColumns = []string{"gameid", "league", "date", "side", "position", "playername", "playerid", "result", "datacompleteness", "gamelength"}

type realPlayer struct {
	key, name string
	last      int64 // ms of the game the name was taken from
	aliases   map[string]bool
}

type realGame struct {
	key       string // league + ":" + gameid; gameid alone is not unique across leagues
	gameID    string
	league    int32
	ms        int64
	blue, red [5]int32 // player indexes
	winner    int      // 1 = blue, 2 = red
	duration  int
	teams     [2]string
}

// realData is the normalized Oracle's Elixir import: leagues become servers,
// players users and games matches.
type realData struct {
	leagues                    []string
	players                    []realPlayer
	games                      []realGame
	members                    [][]int32 // per league: sorted player indexes that played there
	skipped                    int       // games dropped as incomplete or inconsistent
	outRange                   int       // games outside the seed's time window
	rejected                   map[string]int
	fallbackRows, aliasChanges int
	sourceYearDifferences      int
}

type oeRow struct {
	side, key, name string
	won             bool
	role            int
	page, team      string
	fallback        bool
}

// loadOracle reads the given CSVs and keeps only complete games: exactly five
// distinct players per side, one winning side, inside [start, end).
func loadOracle(paths []string, start, end time.Time) (*realData, error) {
	return loadOracleWithPages(paths, start, end, nil)
}

func loadOracleWithPages(paths []string, start, end time.Time, pagePaths []string) (*realData, error) {
	pages, err := leaguepediaPages(pagePaths)
	if err != nil {
		return nil, err
	}
	type pending struct {
		league, gameID string
		ms             int64
		rows           []oeRow
		bad            string
		duration       int
		yearDiff       bool
		seen           map[oeRow]bool
	}
	listed := map[string]bool{}
	for _, path := range paths {
		abs, err := filepath.Abs(path)
		if err != nil {
			return nil, err
		}
		if listed[abs] {
			return nil, fmt.Errorf("%s: listed twice in --oracle", path)
		}
		listed[abs] = true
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
			when, dateErr := time.Parse("2006-01-02 15:04:05", strings.TrimSpace(rec["date"]))
			year := strings.TrimSpace(rec["year"])
			if year == "" && dateErr == nil {
				year = strconv.Itoa(when.Year())
			}
			key := league + ":" + year + ":" + gameID
			p := byKey[key]
			if p == nil {
				p = &pending{league: league, gameID: gameID, seen: map[oeRow]bool{}}
				p.ms = when.UTC().UnixMilli()
				p.duration, _ = strconv.Atoi(strings.TrimSpace(rec["gamelength"]))
				p.yearDiff = dateErr == nil && year != strconv.Itoa(when.Year())
				byKey[key] = p
			}
			reject := func(reason string) {
				if p.bad == "" || reason < p.bad {
					p.bad = reason
				}
			}
			if dateErr != nil {
				reject("invalid_date")
			} else if p.ms != when.UnixMilli() {
				reject("inconsistent_game_date")
			}
			yearNumber, yearErr := strconv.Atoi(year)
			if yearErr != nil || yearNumber < 1900 || yearNumber > 2199 {
				reject("invalid_source_year")
			}
			if strings.TrimSpace(rec["datacompleteness"]) != "complete" {
				reject("incomplete_source_game")
			}
			duration, e := strconv.Atoi(strings.TrimSpace(rec["gamelength"]))
			if e != nil || duration <= 0 || duration > 14400 {
				reject("invalid_duration")
			} else if duration != p.duration {
				reject("inconsistent_duration")
			}
			name := strings.TrimSpace(rec["playername"])
			pkey := strings.TrimSpace(rec["playerid"])
			page := pages[strings.ToLower(name)]
			fallback := false
			if pkey != "" {
				pkey = "oe:" + pkey
			} else if page != "" {
				pkey = "lp:" + page
				fallback = true
			} else {
				reject("missing_stable_player_id")
			}
			side := strings.ToLower(strings.TrimSpace(rec["side"]))
			result := strings.TrimSpace(rec["result"])
			if pkey == "" {
				return nil
			}
			if name == "" || (side != "blue" && side != "red") || (result != "0" && result != "1") {
				reject("invalid_player_row")
				return nil
			}
			role, ok := map[string]int{"top": 0, "jng": 1, "mid": 2, "bot": 3, "sup": 4}[strings.TrimSpace(rec["position"])]
			if !ok {
				reject("invalid_role")
			}
			team := strings.TrimSpace(rec["teamid"])
			if team == "" {
				team = strings.TrimSpace(rec["teamname"])
			}
			// Yearly files can overlap (a game exported in two files); an identical
			// player row is the same record, not a sixth player.
			row := oeRow{side: side, key: pkey, name: name, won: result == "1", role: role, page: page, team: team, fallback: fallback}
			if !p.seen[row] {
				p.seen[row] = true
				p.rows = append(p.rows, row)
			}
			return nil
		}); err != nil {
			return nil, fmt.Errorf("%s: %w", path, err)
		}
	}

	d := &realData{rejected: map[string]int{}}
	keys := make([]string, 0, len(byKey))
	for k := range byKey {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	pageOracle := map[string]string{}
	for _, k := range keys {
		p := byKey[k]
		_, _, _, ok := sides(p.rows)
		if p.bad != "" || !ok {
			continue
		}
		for _, r := range p.rows {
			if r.page != "" && !r.fallback {
				if old, seen := pageOracle[r.page]; !seen {
					pageOracle[r.page] = r.key
				} else if old != r.key {
					pageOracle[r.page] = ""
				}
			}
		}
	}
	leagueIdx := map[string]int32{}
	playerIdx := map[string]int32{}
	lo, hi := start.UnixMilli(), end.UnixMilli()
	for _, k := range keys {
		p := byKey[k]
		for i, r := range p.rows {
			if r.fallback {
				if known, ok := pageOracle[r.page]; ok {
					if known == "" {
						p.bad = "ambiguous_identity_crosswalk"
					} else {
						p.rows[i].key = known
					}
				}
			}
		}
		blue, red, winner, ok := sides(p.rows)
		if p.bad != "" || !ok {
			d.skipped++
			reason := p.bad
			if reason == "" {
				reason = "invalid_teams_players_or_roles"
			}
			d.rejected[reason]++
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
		g := realGame{key: k, gameID: p.gameID, league: li, ms: p.ms, winner: winner, duration: p.duration, teams: [2]string{blue[0].team, red[0].team}}
		for i, r := range append(blue, red...) {
			pi, seen := playerIdx[r.key]
			if !seen {
				pi = int32(len(d.players))
				playerIdx[r.key] = pi
				d.players = append(d.players, realPlayer{key: r.key, name: sourceDisplayName(r.name), last: p.ms, aliases: map[string]bool{}})
			} else if p.ms > d.players[pi].last || (p.ms == d.players[pi].last && sourceDisplayName(r.name) < d.players[pi].name) {
				d.players[pi].name, d.players[pi].last = sourceDisplayName(r.name), p.ms
			}
			d.players[pi].aliases[r.name] = true
			if r.fallback {
				d.fallbackRows++
			}
			if i < 5 {
				g.blue[i] = pi
			} else {
				g.red[i-5] = pi
			}
		}
		d.games = append(d.games, g)
		if p.yearDiff {
			d.sourceYearDifferences++
		}
	}
	slices.SortFunc(d.games, func(a, b realGame) int {
		if c := cmp.Compare(a.ms, b.ms); c != 0 {
			return c
		}
		return strings.Compare(a.key, b.key)
	})
	for _, p := range d.players {
		if len(p.aliases) > 1 {
			d.aliasChanges++
		}
	}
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
	positions := map[string]bool{}
	for _, r := range rows {
		pos := fmt.Sprintf("%s:%d", r.side, r.role)
		if seen[r.key] || positions[pos] {
			return nil, nil, 0, false
		}
		seen[r.key] = true
		positions[pos] = true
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
			if r.won != side[0].won || r.team != side[0].team {
				return nil, nil, 0, false
			}
		}
	}
	if blue[0].won == red[0].won {
		return nil, nil, 0, false
	}
	if blue[0].team != "" && blue[0].team == red[0].team {
		return nil, nil, 0, false
	}
	slices.SortFunc(blue, func(a, b oeRow) int { return cmp.Compare(a.role, b.role) })
	slices.SortFunc(red, func(a, b oeRow) int { return cmp.Compare(a.role, b.role) })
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
	defer func() { _ = f.Close() }()
	r := csv.NewReader(f)
	r.ReuseRecord = true
	header, err := r.Read()
	if err != nil {
		return fmt.Errorf("reading header: %w", err)
	}
	col := map[string]int{}
	for i, h := range header {
		name := strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\uFEFF")))
		if _, seen := col[name]; seen {
			return fmt.Errorf("duplicate column %q", name)
		}
		col[name] = i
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
		for _, name := range append(append([]string{}, oeColumns...), "year", "teamid", "teamname") {
			if i, ok := col[name]; ok && i < len(row) {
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
		strconv.Itoa(len(d.leagues)) + " leagues; excluded " + strconv.Itoa(d.skipped) + ", " +
		strconv.Itoa(d.outRange) + " outside the seed window (see SOURCES.json for exclusion reasons)"
}
