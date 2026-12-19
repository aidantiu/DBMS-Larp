// Package seedverify checks paired CSVs and independently replays every match.
package seedverify

import (
	"crypto/sha256"
	"encoding/csv"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"hash"
	"io"
	"math"
	"os"
	"path/filepath"
	"strconv"
	"time"
	"unicode/utf8"
)

type Table struct {
	Rows   int64  `json:"rows"`
	SHA256 string `json:"sha256"`
}
type Report struct {
	Tables          map[string]Table `json:"tables"`
	ReferenceGames  int64            `json:"independent_elo_games"`
	RealGames       int64            `json:"real_games"`
	SyntheticGames  int64            `json:"synthetic_games"`
	Ratings         int              `json:"ratings"`
	Messages        int64            `json:"messages"`
	CalibratedGames int64            `json:"calibrated_source_games_checked"`
}
type reader struct {
	f    *os.File
	r    *csv.Reader
	h    hash.Hash
	rows int64
	name string
}

func open(dir, name string) (*reader, error) {
	f, e := os.Open(filepath.Join(dir, name+".csv"))
	if e != nil {
		return nil, e
	}
	h := sha256.New()
	return &reader{f: f, r: csv.NewReader(io.TeeReader(f, h)), h: h, name: name}, nil
}
func (t *reader) next() ([]string, error) {
	row, e := t.r.Read()
	if e == nil {
		t.rows++
	}
	return row, e
}
func (t *reader) finish(r *Report) error {
	if _, e := t.next(); e != io.EOF {
		return fmt.Errorf("%s: unexpected trailing row or CSV error: %v", t.name, e)
	}
	r.Tables[t.name] = Table{t.rows, hex.EncodeToString(t.h.Sum(nil))}
	return nil
}
func id(s string) (int64, error) {
	v, e := strconv.ParseInt(s, 10, 64)
	if e != nil || v <= 0 {
		return 0, fmt.Errorf("invalid positive ID %q", s)
	}
	return v, nil
}
func name(s string) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) > 0 && utf8.RuneCountInString(s) <= 64
}

func timestamp(s string) bool {
	for _, layout := range []string{time.RFC3339, "2006-01-02 15:04:05.000Z07", "2006-01-02 15:04:05.000Z07:00"} {
		if _, e := time.Parse(layout, s); e == nil {
			return true
		}
	}
	return false
}

type pair struct{ s, u int64 }
type channel struct {
	s    int64
	name string
}

func Verify(dir string) (Report, error) {
	report := Report{Tables: map[string]Table{}}
	files := map[string]*reader{}
	for _, n := range []string{"users", "servers", "server_members", "channels", "matches", "matches_raw", "match_players", "player_ratings", "player_stats_raw", "messages", "messages_raw"} {
		t, e := open(dir, n)
		if e != nil {
			for _, v := range files {
				_ = v.f.Close()
			}
			return report, e
		}
		files[n] = t
	}
	defer func() {
		for _, v := range files {
			_ = v.f.Close()
		}
	}()
	fail := func(s string) (Report, error) { return report, fmt.Errorf("seed verification: %s", s) }
	users, servers := map[int64]string{}, map[int64]string{}
	userFlags, serverFlags := map[int64]bool{}, map[int64]bool{}
	for _, n := range []string{"users", "servers"} {
		target, flags := users, userFlags
		if n == "servers" {
			target, flags = servers, serverFlags
		}
		for {
			r, e := files[n].next()
			if e == io.EOF {
				break
			}
			if e != nil || len(r) != 3 {
				return fail("invalid " + n + " CSV")
			}
			k, e := id(r[0])
			flag, b := strconv.ParseBool(r[2])
			if e != nil || b != nil || !name(r[1]) || target[k] != "" {
				return fail("invalid/duplicate " + n)
			}
			target[k], flags[k] = r[1], flag
		}
		report.Tables[n] = Table{files[n].rows, hex.EncodeToString(files[n].h.Sum(nil))}
	}
	members := map[pair]bool{}
	memberCounts := map[int64]int{}
	for {
		r, e := files["server_members"].next()
		if e == io.EOF {
			break
		}
		if e != nil || len(r) != 3 {
			return fail("invalid memberships CSV")
		}
		s, se := id(r[0])
		u, ue := id(r[1])
		key := pair{s, u}
		if se != nil || ue != nil || servers[s] == "" || users[u] == "" || members[key] || !timestamp(r[2]) {
			return fail("invalid/duplicate membership")
		}
		members[key] = true
		memberCounts[s]++
	}
	report.Tables["server_members"] = Table{files["server_members"].rows, hex.EncodeToString(files["server_members"].h.Sum(nil))}
	channels := map[int64]channel{}
	for {
		r, e := files["channels"].next()
		if e == io.EOF {
			break
		}
		if e != nil || len(r) != 4 {
			return fail("invalid channels CSV")
		}
		k, ke := id(r[0])
		s, se := id(r[1])
		_, seen := channels[k]
		if ke != nil || se != nil || servers[s] == "" || seen || !name(r[2]) || !utf8.ValidString(r[3]) || utf8.RuneCountInString(r[3]) > 64 {
			return fail("invalid/duplicate channel")
		}
		channels[k] = channel{s, r[2]}
	}
	report.Tables["channels"] = Table{files["channels"].rows, hex.EncodeToString(files["channels"].h.Sum(nil))}
	state := map[pair]int{}
	sources := map[string]bool{}
	realUsers := map[int64]bool{}
	realFacts := map[string]sourceFact{}
	leagueGames := map[int64]int{}
	var lastMatch int64
	for {
		r, e := files["matches_raw"].next()
		if e == io.EOF {
			break
		}
		if e != nil || len(r) != 9 {
			return fail("invalid raw match CSV")
		}
		n, ne := files["matches"].next()
		if ne != nil || len(n) != 7 {
			return fail("missing normalized match")
		}
		mid, me := id(r[0])
		s, se := id(r[1])
		synthetic, be := strconv.ParseBool(r[5])
		if me != nil || se != nil || be != nil || mid <= lastMatch || servers[s] != r[2] || !timestamp(r[4]) {
			return fail("invalid match metadata/order")
		}
		lastMatch = mid
		for i, j := range []int{0, 1, 3, 4, 5, 6, 7} {
			if n[i] != r[j] {
				return fail("paired match values differ")
			}
		}
		if r[3] != "seed-"+r[0] {
			return fail("unexpected match idempotency key")
		}
		if synthetic != serverFlags[s] {
			return fail("match synthetic flag differs from owning server")
		}
		if synthetic {
			if r[6] != "synthetic" || r[7] != "" {
				return fail("synthetic source mislabeled")
			}
			report.SyntheticGames++
		} else {
			if r[6] != "oracles_elixir" || r[7] == "" || sources[r[7]] {
				return fail("real source identity invalid")
			}
			sources[r[7]] = true
			report.RealGames++
		}
		var game struct {
			Winner   int `json:"winner"`
			Duration int `json:"duration_seconds"`
			Players  []struct {
				User   string `json:"user_id"`
				Team   int    `json:"team"`
				Before int    `json:"mmr_before"`
				After  int    `json:"mmr_after"`
			} `json:"players"`
		}
		if e = json.Unmarshal([]byte(r[8]), &game); e != nil || len(game.Players) != 10 || (game.Winner != 1 && game.Winner != 2) {
			return fail("invalid match payload")
		}
		sums := [2]int{}
		counts := [2]int{}
		seen := map[int64]bool{}
		for _, p := range game.Players {
			u, e := id(p.User)
			v, ok := state[pair{s, u}]
			if !ok {
				v = 1500
			}
			if e != nil || seen[u] || !members[pair{s, u}] || p.Team < 1 || p.Team > 2 || p.Before != v {
				return fail("invalid participant or unreplayed rating")
			}
			seen[u] = true
			counts[p.Team-1]++
			sums[p.Team-1] += p.Before
		}
		if counts[0] != 5 || counts[1] != 5 {
			return fail("not five players per team")
		}
		if !synthetic {
			fact := sourceFact{winner: game.Winner, duration: game.Duration, league: s, index: leagueGames[s]}
			leagueGames[s]++
			for i, p := range game.Players {
				fact.players[i], _ = id(p.User)
			}
			realFacts[r[7]] = fact
		}
		score := 0.0
		if game.Winner == 1 {
			score = 1
		}
		delta := int(math.Round(32 * (score - 1/(1+math.Exp(float64(sums[1]-sums[0])*math.Ln10/2000)))))
		for _, p := range game.Players {
			u, _ := id(p.User)
			want := p.Before + delta
			if p.Team == 2 {
				want = p.Before - delta
			}
			if p.After != want || p.After < math.MinInt32 || p.After > math.MaxInt32 {
				return fail("independent Elo reference mismatch")
			}
			state[pair{s, u}] = p.After
			if !synthetic {
				realUsers[u] = true
			}
			row, e := files["match_players"].next()
			if e != nil || len(row) != 5 || row[0] != r[0] || row[1] != p.User || row[2] != strconv.Itoa(p.Team) || row[3] != strconv.Itoa(p.Before) || row[4] != strconv.Itoa(p.After) {
				return fail("normalized match players differ from replay")
			}
		}
		report.ReferenceGames++
	}
	for _, n := range []string{"matches_raw", "matches", "match_players"} {
		if e := files[n].finish(&report); e != nil {
			return report, e
		}
	}
	for u, flag := range userFlags {
		if flag == realUsers[u] {
			return fail("user synthetic flag differs from source participation")
		}
	}
	rated := map[pair]bool{}
	for {
		r, e := files["player_ratings"].next()
		if e == io.EOF {
			break
		}
		raw, re := files["player_stats_raw"].next()
		if e != nil || re != nil || len(r) != 4 || len(raw) != 6 {
			return fail("invalid paired rating CSV")
		}
		s, se := id(r[0])
		u, ue := id(r[1])
		key := pair{s, u}
		v, ok := state[key]
		if !ok {
			v = 1500
		}
		flag, be := strconv.ParseBool(r[3])
		if se != nil || ue != nil || be != nil || flag != serverFlags[s] || rated[key] || !members[key] || r[2] != strconv.Itoa(v) {
			return fail("final rating differs from replay")
		}
		rated[key] = true
		if raw[0] != r[0] || raw[1] != r[1] || raw[2] != servers[s] || raw[3] != users[u] || raw[4] != r[2] || raw[5] != r[3] {
			return fail("paired rating metadata differs")
		}
	}
	if len(rated) != len(members) {
		return fail("missing membership rating")
	}
	report.Ratings = len(rated)
	for _, n := range []string{"player_ratings", "player_stats_raw"} {
		if e := files[n].finish(&report); e != nil {
			return report, e
		}
	}
	var lastMessage int64
	for {
		r, e := files["messages"].next()
		if e == io.EOF {
			break
		}
		raw, re := files["messages_raw"].next()
		if e != nil || re != nil || len(r) != 5 || len(raw) != 9 {
			return fail("invalid paired message CSV")
		}
		ch, ce := id(r[0])
		mid, me := id(r[1])
		u, ue := id(r[2])
		c, ok := channels[ch]
		if ce != nil || me != nil || ue != nil || !ok || mid <= lastMessage || !members[pair{c.s, u}] || !timestamp(r[4]) || !utf8.ValidString(r[3]) {
			return fail("message identity/order/membership invalid")
		}
		lastMessage = mid
		for i, j := range []int{0, 1, 3, 7, 8} {
			if r[i] != raw[j] {
				return fail("paired message values differ")
			}
		}
		if raw[2] != strconv.FormatInt(c.s, 10) || raw[4] != c.name || raw[5] != servers[c.s] || raw[6] != users[u] {
			return fail("message metadata differs")
		}
		report.Messages++
	}
	for _, n := range []string{"messages", "messages_raw"} {
		if e := files[n].finish(&report); e != nil {
			return report, e
		}
	}
	if _, e := os.Stat(filepath.Join(dir, "CALIBRATION.json")); e == nil {
		checked, e := verifyCalibration(dir, realFacts, leagueGames, memberCounts, serverFlags)
		if e != nil {
			return report, e
		}
		report.CalibratedGames = checked
		if checked != report.SyntheticGames {
			return fail("not all generated games were calibrated")
		}
	} else if !os.IsNotExist(e) {
		return report, e
	}
	return report, nil
}
