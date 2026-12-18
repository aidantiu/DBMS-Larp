package main

import (
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aidantiu/DBMS-Larp/api/elo"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

type importAudit struct {
	InputRows            int            `json:"input_rows"`
	TeamRows             int            `json:"team_rows_ignored"`
	MissingGameIDRows    int            `json:"rows_without_game_id"`
	GamesSeen            int            `json:"source_games_seen"`
	AcceptedGames        int            `json:"accepted_games"`
	Rejected             map[string]int `json:"rejected_games_by_reason"`
	Players              int            `json:"real_players"`
	Teams                int            `json:"source_teams"`
	Leagues              int            `json:"real_leagues"`
	DateStart            string         `json:"date_start"`
	DateEnd              string         `json:"date_end"`
	AliasChanges         int            `json:"stable_players_with_multiple_handles"`
	LeaguepediaPlayers   int            `json:"cached_leaguepedia_player_rows"`
	LeaguepediaFallbacks int            `json:"leaguepedia_identity_fallbacks"`
	ReferenceGames       int            `json:"independent_reference_games_checked"`
	SampleGames          int            `json:"deterministic_reference_sample_size"`
	SampleDigest         string         `json:"reference_sample_sha256"`
}
type importedPlayer struct {
	Key, Name, Team, Role string
	Side, Result          int
}
type importedGame struct {
	Key, League, Date string
	At                time.Time
	Players           []importedPlayer
	Invalid           string
}
type playerState struct {
	Name    string
	Aliases map[string]bool
	ID      int64
}
type importedServer struct {
	Name                 string
	ID, General, Summary int64
	Members              map[string]time.Time
	Ratings, Reference   map[string]int
}
type rawImportedPlayer struct {
	UserID    string `json:"user_id"`
	Team      int    `json:"team"`
	MMRBefore int    `json:"mmr_before"`
	MMRAfter  int    `json:"mmr_after"`
}

func parseSourceDate(value string) (time.Time, error) {
	for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05", "2006-01-02 15:04:05.000", "2006-01-02"} {
		if t, e := time.Parse(layout, value); e == nil {
			return t.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("invalid source date %q", value)
}
func displayName(value string) string {
	value = strings.TrimSpace(value)
	if utf8.RuneCountInString(value) <= 64 {
		return value
	}
	digest := sha256.Sum256([]byte(value))
	return string([]rune(value)[:55]) + "_" + hex.EncodeToString(digest[:4])
}
func readLeaguepedia(dir string, sources []sourceEntry) (map[string]string, int, error) {
	aliases := map[string]string{}
	count := 0
	for _, source := range sources {
		if source.Source != "leaguepedia" {
			continue
		}
		b, e := os.ReadFile(filepath.Join(dir, source.File))
		if e != nil {
			return nil, 0, e
		}
		var doc struct {
			Error json.RawMessage `json:"error"`
			Cargo []struct {
				Title map[string]string `json:"title"`
			} `json:"cargoquery"`
		}
		if e = json.Unmarshal(b, &doc); e != nil {
			return nil, 0, e
		}
		if len(doc.Error) > 0 {
			return nil, 0, fmt.Errorf("Leaguepedia snapshot contains an API error: %s", source.File)
		}
		for _, row := range doc.Cargo {
			page, handle := row.Title["OverviewPage"], row.Title["ID"]
			if page == "" || handle == "" {
				continue
			}
			count++
			key := strings.ToLower(handle)
			if old, ok := aliases[key]; ok && old != page {
				aliases[key] = ""
			} else if !ok {
				aliases[key] = page
			}
		}
	}
	return aliases, count, nil
}

func readOracle(dir string, sources []sourceEntry, aliases map[string]string, audit *importAudit) ([]*importedGame, error) {
	games := map[string]*importedGame{}
	seen := map[string]bool{}
	// Crosswalk cached page identities back to an authoritative Oracle ID when
	// another source row provides one. Never split that player on missing-ID rows.
	pageOracle := map[string]string{}
	found := false
	for _, source := range sources {
		if source.Source != "oracles_elixir" {
			continue
		}
		found = true
		f, e := os.Open(filepath.Join(dir, source.File))
		if e != nil {
			return nil, e
		}
		r := csv.NewReader(f)
		r.ReuseRecord = true
		header, e := r.Read()
		if e != nil {
			_ = f.Close()
			return nil, e
		}
		columns := map[string]int{}
		for i, h := range header {
			columns[strings.TrimPrefix(strings.TrimSpace(h), "\uFEFF")] = i
		}
		for _, name := range []string{"gameid", "datacompleteness", "league", "date", "position", "playername", "playerid", "side", "teamname", "result"} {
			if _, ok := columns[name]; !ok {
				_ = f.Close()
				return nil, fmt.Errorf("missing Oracle column %s", name)
			}
		}
		get := func(row []string, name string) string {
			if i, ok := columns[name]; ok {
				return strings.TrimSpace(row[i])
			}
			return ""
		}
		for {
			row, err := r.Read()
			if err == io.EOF {
				break
			}
			if err != nil {
				_ = f.Close()
				return nil, fmt.Errorf("%s: %w", source.File, err)
			}
			audit.InputRows++
			gid := get(row, "gameid")
			if gid == "" {
				audit.MissingGameIDRows++
				continue
			}
			year := get(row, "year")
			if year == "" && len(get(row, "date")) >= 4 {
				year = get(row, "date")[:4]
			}
			key := "oe:" + year + ":" + gid
			seen[key] = true
			role := get(row, "position")
			if role == "team" {
				audit.TeamRows++
				continue
			}
			g := games[key]
			if g == nil {
				g = &importedGame{Key: key, League: get(row, "league"), Date: get(row, "date")}
				games[key] = g
			}
			if get(row, "datacompleteness") != "complete" {
				g.Invalid = "incomplete_source_game"
			}
			if get(row, "league") != g.League || get(row, "date") != g.Date {
				g.Invalid = "inconsistent_game_metadata"
			}
			if !strings.Contains("|top|jng|mid|bot|sup|", "|"+role+"|") {
				g.Invalid = "unsupported_player_role"
			}
			identity := get(row, "playerid")
			if identity != "" {
				identity = "oe:" + identity
				if page := aliases[strings.ToLower(get(row, "playername"))]; page != "" {
					if old, ok := pageOracle[page]; !ok {
						pageOracle[page] = identity
					} else if old != identity {
						pageOracle[page] = ""
					}
				}
			} else if page := aliases[strings.ToLower(get(row, "playername"))]; page != "" {
				identity = "lp:" + page
				audit.LeaguepediaFallbacks++
			} else {
				g.Invalid = "missing_stable_player_id"
			}
			side := 0
			switch get(row, "side") {
			case "Blue":
				side = 1
			case "Red":
				side = 2
			default:
				g.Invalid = "invalid_side"
			}
			result, e := strconv.Atoi(get(row, "result"))
			if e != nil || (result != 0 && result != 1) {
				g.Invalid = "invalid_result"
			}
			team := get(row, "teamid")
			if team == "" {
				team = "name:" + get(row, "teamname")
			}
			if get(row, "playername") == "" || get(row, "teamname") == "" {
				g.Invalid = "missing_display_name"
			}
			g.Players = append(g.Players, importedPlayer{identity, get(row, "playername"), team, role, side, result})
		}
		_ = f.Close()
	}
	if !found {
		return nil, errors.New("no Oracle CSV registered in source manifest")
	}
	audit.GamesSeen = len(seen)
	if len(seen) > len(games) {
		audit.Rejected["team_rows_only"] = len(seen) - len(games)
	}
	var accepted []*importedGame
	roles := map[string]int{"top": 0, "jng": 1, "mid": 2, "bot": 3, "sup": 4}
	for _, g := range games {
		for i, p := range g.Players {
			if strings.HasPrefix(p.Key, "lp:") {
				if identity, ok := pageOracle[strings.TrimPrefix(p.Key, "lp:")]; ok {
					if identity == "" {
						g.Invalid = "ambiguous_identity_crosswalk"
					} else {
						g.Players[i].Key = identity
					}
				}
			}
		}
		if g.Invalid == "" {
			if g.League == "" || len(g.Players) != 10 {
				g.Invalid = "not_ten_players"
			} else {
				players := map[string]bool{}
				positions := map[string]bool{}
				teams := map[int]string{}
				results := map[int]int{}
				sides := map[int]int{}
				for _, p := range g.Players {
					pos := fmt.Sprintf("%d:%s", p.Side, p.Role)
					if players[p.Key] || positions[pos] {
						g.Invalid = "duplicate_player_or_role"
					}
					players[p.Key] = true
					positions[pos] = true
					sides[p.Side]++
					if name, ok := teams[p.Side]; ok && name != p.Team {
						g.Invalid = "inconsistent_team"
					}
					teams[p.Side] = p.Team
					if result, ok := results[p.Side]; ok && result != p.Result {
						g.Invalid = "inconsistent_team_result"
					}
					results[p.Side] = p.Result
				}
				if sides[1] != 5 || sides[2] != 5 || results[1]+results[2] != 1 || teams[1] == teams[2] {
					g.Invalid = "invalid_teams_or_winner"
				}
			}
		}
		if g.Invalid == "" {
			var err error
			g.At, err = parseSourceDate(g.Date)
			if err != nil {
				g.Invalid = "invalid_date"
			} else if _, err = snowflake.Pack(g.At.AddDate(-1, 0, 0).UnixMilli(), 102, 0); err != nil {
				g.Invalid = "date_outside_snowflake_range"
			} else if _, err = snowflake.Pack(g.At.UnixMilli(), 105, 0); err != nil {
				g.Invalid = "date_outside_snowflake_range"
			}
		}
		if g.Invalid != "" {
			audit.Rejected[g.Invalid]++
			continue
		}
		sort.Slice(g.Players, func(i, j int) bool {
			a, b := g.Players[i], g.Players[j]
			if a.Side != b.Side {
				return a.Side < b.Side
			}
			return roles[a.Role] < roles[b.Role]
		})
		accepted = append(accepted, g)
	}
	sort.Slice(accepted, func(i, j int) bool {
		if !accepted[i].At.Equal(accepted[j].At) {
			return accepted[i].At.Before(accepted[j].At)
		}
		return accepted[i].Key < accepted[j].Key
	})
	if len(accepted) == 0 {
		return nil, errors.New("no complete games with ten identified players")
	}
	audit.AcceptedGames = len(accepted)
	return accepted, nil
}

// Independent replay state and formula; no calls to api/elo in this reference.
func referenceDelta(a, b []int, winner int) int {
	x, y := 0, 0
	for _, v := range a {
		x += v
	}
	for _, v := range b {
		y += v
	}
	p := 1 / (1 + math.Exp(float64(y-x)*math.Ln10/(5*400)))
	score := 0.0
	if winner == 1 {
		score = 1
	}
	return int(math.Round(32 * (score - p)))
}
func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func importSources(rawDir, out string, randomSeed uint64) error {
	sources, err := readSources(rawDir)
	if err != nil {
		return err
	}
	aliases, n, err := readLeaguepedia(rawDir, sources)
	if err != nil {
		return err
	}
	if n == 0 {
		return errors.New("at least one valid cached Leaguepedia player snapshot is required")
	}
	audit := importAudit{Rejected: map[string]int{}, LeaguepediaPlayers: n}
	games, err := readOracle(rawDir, sources, aliases, &audit)
	if err != nil {
		return err
	}
	users := map[string]*playerState{}
	servers := map[string]*importedServer{}
	teams := map[string]bool{}
	for _, g := range games {
		s := servers[g.League]
		if s == nil {
			s = &importedServer{Name: displayName(g.League), Members: map[string]time.Time{}, Ratings: map[string]int{}, Reference: map[string]int{}}
			servers[g.League] = s
		}
		for _, p := range g.Players {
			u := users[p.Key]
			if u == nil {
				u = &playerState{Aliases: map[string]bool{}}
				users[p.Key] = u
			}
			u.Name = displayName(p.Name)
			u.Aliases[p.Name] = true
			teams[p.Team] = true
			if _, ok := s.Members[p.Key]; !ok {
				s.Members[p.Key] = g.At
			}
		}
	}
	base := games[0].At.AddDate(-1, 0, 0).UnixMilli()
	for i, key := range sortedKeys(users) {
		users[key].ID = id(base+int64(i), 102, 0)
		if len(users[key].Aliases) > 1 {
			audit.AliasChanges++
		}
	}
	for i, key := range sortedKeys(servers) {
		s := servers[key]
		s.ID = id(base+int64(i), 103, 0)
		s.General = id(base+int64(i)*2, 104, 0)
		s.Summary = id(base+int64(i)*2+1, 104, 0)
	}
	if err = freshDirectory(out); err != nil {
		return err
	}
	writer := &seed{cfg: config{out: out}}
	tables := map[string]*table{}
	for _, name := range datasetTables {
		table, e := writer.create(name)
		if e != nil {
			return e
		}
		tables[name] = table
	}
	defer func() {
		for _, table := range tables {
			_ = table.f.Close()
		}
	}()
	put := func(name string, row ...string) error { return tables[name].row(row...) }
	for _, key := range sortedKeys(users) {
		u := users[key]
		if err = put("users", i64(u.ID), u.Name, "false"); err != nil {
			return err
		}
	}
	for _, key := range sortedKeys(servers) {
		s := servers[key]
		if err = put("servers", i64(s.ID), s.Name, "false"); err != nil {
			return err
		}
		if err = put("channels", i64(s.General), i64(s.ID), "general", "Text"); err != nil {
			return err
		}
		if err = put("channels", i64(s.Summary), i64(s.ID), "match-results", "Text"); err != nil {
			return err
		}
		for _, user := range sortedKeys(s.Members) {
			if err = put("server_members", i64(s.ID), i64(users[user].ID), s.Members[user].Format(time.RFC3339)); err != nil {
				return err
			}
		}
	}
	sample := make([]string, len(games))
	for i, g := range games {
		digest := sha256.Sum256([]byte(fmt.Sprintf("%d:%s", randomSeed, g.Key)))
		sample[i] = hex.EncodeToString(digest[:]) + ":" + g.Key
	}
	sort.Strings(sample)
	sample = sample[:min(1000, len(sample))]
	sampleHash := sha256.Sum256([]byte(strings.Join(sample, "\n")))
	audit.SampleDigest = hex.EncodeToString(sampleHash[:])
	audit.SampleGames = len(sample)
	var lastMS int64 = -1
	var seq int64
	for _, g := range games {
		ms := g.At.UnixMilli()
		if ms == lastMS {
			seq++
		} else {
			lastMS, seq = ms, 0
		}
		if seq > 4095 {
			return errors.New("too many simultaneous source games for Snowflake sequence")
		}
		s := servers[g.League]
		a, b, ra, rb := make([]int, 5), make([]int, 5), make([]int, 5), make([]int, 5)
		for i, p := range g.Players {
			m, ok := s.Ratings[p.Key]
			if !ok {
				m = 1500
			}
			ref, ok := s.Reference[p.Key]
			if !ok {
				ref = 1500
			}
			if i < 5 {
				a[i], ra[i] = m, ref
			} else {
				b[i-5], rb[i-5] = m, ref
			}
		}
		winner := 2
		if g.Players[0].Result == 1 {
			winner = 1
		}
		na, nb, e := elo.Apply(a, b, winner)
		if e != nil {
			return e
		}
		delta := referenceDelta(ra, rb, winner)
		mid := id(ms, 105, seq)
		key := "source-" + g.Key
		rawPlayers := make([]rawImportedPlayer, 10)
		for i, p := range g.Players {
			before, after, refAfter := a[i%5], na[i%5], ra[i%5]+delta
			if i >= 5 {
				before, after, refAfter = b[i-5], nb[i-5], rb[i-5]-delta
			}
			if before != s.ReferenceOrStart(p.Key) || after != refAfter {
				return fmt.Errorf("independent Elo reference mismatch for %s", g.Key)
			}
			s.Ratings[p.Key], s.Reference[p.Key] = after, refAfter
			rawPlayers[i] = rawImportedPlayer{i64(users[p.Key].ID), p.Side, before, after}
			if err = put("match_players", i64(mid), i64(users[p.Key].ID), strconv.Itoa(p.Side), strconv.Itoa(before), strconv.Itoa(after)); err != nil {
				return err
			}
		}
		audit.ReferenceGames++
		raw, e := json.Marshal(map[string]any{"winner": winner, "players": rawPlayers, "source_game_id": g.Key})
		if e != nil {
			return e
		}
		if err = put("matches", i64(mid), i64(s.ID), key, g.At.Format(time.RFC3339), "false", "oracles_elixir", g.Key); err != nil {
			return err
		}
		if err = put("matches_raw", i64(mid), i64(s.ID), s.Name, key, g.At.Format(time.RFC3339), "false", "oracles_elixir", g.Key, string(raw)); err != nil {
			return err
		}
		author := users[g.Players[(winner-1)*5].Key]
		messageID := id(ms, 101, seq)
		content := fmt.Sprintf("Professional match %s: team %d won.", g.Key, winner)
		if err = put("messages", i64(s.Summary), i64(messageID), i64(author.ID), content, g.At.Format(time.RFC3339)); err != nil {
			return err
		}
		if err = put("messages_raw", i64(s.Summary), i64(messageID), i64(s.ID), i64(author.ID), "match-results", s.Name, author.Name, content, g.At.Format(time.RFC3339)); err != nil {
			return err
		}
	}
	for _, key := range sortedKeys(servers) {
		s := servers[key]
		for _, user := range sortedKeys(s.Members) {
			mmr := strconv.Itoa(s.Ratings[user])
			if err = put("player_ratings", i64(s.ID), i64(users[user].ID), mmr, "false"); err != nil {
				return err
			}
			if err = put("player_stats_raw", i64(s.ID), i64(users[user].ID), s.Name, users[user].Name, mmr, "false"); err != nil {
				return err
			}
		}
	}
	for _, name := range datasetTables {
		if err = tables[name].close(); err != nil {
			return err
		}
	}
	audit.Players, audit.Teams, audit.Leagues = len(users), len(teams), len(servers)
	audit.DateStart = games[0].At.Format(time.RFC3339)
	audit.DateEnd = games[len(games)-1].At.Format(time.RFC3339)
	checks, err := csvEvidence(out)
	if err != nil {
		return err
	}
	evidence := datasetEvidence{Version: 1, Kind: "real-import", Tables: checks, Sources: sources, RealGames: len(games), RealUsers: len(users), RealServers: len(servers), GeneratedMessages: int64(len(games)), Audit: &audit}
	if err = saveJSON(filepath.Join(out, "DATASET.json"), evidence); err != nil {
		return err
	}
	return printJSON(evidence)
}
func (s *importedServer) ReferenceOrStart(user string) int {
	if n, ok := s.Reference[user]; ok {
		return n
	}
	return 1500
}
