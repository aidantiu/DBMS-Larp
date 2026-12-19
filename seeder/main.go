// Command seeder writes the deterministic seed (spec "Seed volumes") as CSV
// files that load.sh COPYs into both schemas. The same --seed and input files
// always give byte-identical files.
//
// With --oracle, Oracle's Elixir match data comes first: each league becomes a
// server, each pro player a user under their public handle, each complete game
// a match (is_synthetic = false, source oracles_elixir). Synthetic community
// servers, users and matches fill the rest of the volumes; messages are always
// generated.
//
//	seeder gen --seed 42 --out /data/seed [--oracle data/raw/2024.csv,data/raw/2025.csv]
package main

import (
	"bufio"
	"cmp"
	"encoding/csv"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/elo"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// Snowflake worker IDs per entity, so IDs never collide across tables.
const (
	workerMessage = 1
	workerUser    = 2
	workerServer  = 3
	workerChannel = 4
	workerMatch   = 5
)

type config struct {
	seed                                   uint64
	out                                    string
	users, servers, matches, messages      int
	largestServer, vocab                   int
	minServer                              int
	membershipSkew, channelSkew, vocabSkew float64
	start, end                             time.Time
	oracle                                 []string
	leaguepedia                            []string
	calibration                            string
}

type server struct {
	id      int64
	name    string
	real    bool    // an Oracle's Elixir league
	members []int32 // user indexes
	chans   []int32 // channel indexes
	chatter *rand.Zipf
}

type channel struct {
	id     int64
	server int32
	name   string
}

type seed struct {
	cfg      config
	r        *rand.Rand
	userIDs  []int64
	userName []string
	servers  []server
	channels []channel
	vocab    []string
	real     *realData // nil without --oracle
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "redis-sync" {
		if err := redisCommand(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "seeder:", err)
			os.Exit(1)
		}
		return
	}
	if len(os.Args) < 2 || os.Args[1] != "gen" {
		fmt.Fprintln(os.Stderr, "usage: seeder gen --seed N --out DIR [--scale F] [--oracle CSV[,CSV...]]")
		os.Exit(2)
	}
	fs := flag.NewFlagSet("gen", flag.ExitOnError)
	s := fs.Uint64("seed", 42, "random seed driving every choice")
	out := fs.String("out", "seed-out", "output directory for CSV files")
	scale := fs.Float64("scale", 1, "volume multiplier (1 = spec seed volumes)")
	oracle := fs.String("oracle", "", "comma-separated Oracle's Elixir match data CSVs (real leagues, players, games)")
	pages := fs.String("leaguepedia", "", "optional comma-separated cached Leaguepedia Players JSON files")
	calibration := fs.String("calibration", "bootstrap", "bootstrap real chronological league histories, or none for the parametric control")
	_ = fs.Parse(os.Args[2:])

	n := func(v int) int { return max(1, int(math.Round(float64(v)**scale))) }
	cfg := config{
		seed: *s, out: *out,
		users: n(100_000), servers: n(1_000), matches: n(500_000), messages: n(4_000_000),
		largestServer: n(25_000), vocab: 50_000, minServer: 12,
		membershipSkew: 0.63, channelSkew: 1.1, vocabSkew: 1.07,
		start: time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC),
		end:   time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
	}
	if *oracle != "" {
		cfg.oracle = strings.Split(*oracle, ",")
	}
	if *pages != "" {
		cfg.leaguepedia = strings.Split(*pages, ",")
	}
	cfg.calibration = *calibration
	if err := run(cfg); err != nil {
		fmt.Fprintln(os.Stderr, "seeder:", err)
		os.Exit(1)
	}
}

func run(cfg config) error {
	if cfg.calibration != "" && cfg.calibration != "bootstrap" && cfg.calibration != "none" {
		return fmt.Errorf("unknown calibration %q", cfg.calibration)
	}
	if err := os.MkdirAll(cfg.out, 0o755); err != nil {
		return err
	}
	entries, err := os.ReadDir(cfg.out)
	if err != nil {
		return err
	}
	if len(entries) > 0 {
		return fmt.Errorf("output directory is not empty; choose a fresh seed directory")
	}
	g := &seed{cfg: cfg, r: rand.New(rand.NewPCG(cfg.seed, 0x5eed))}
	g.vocab = vocabulary(cfg.vocab)
	if len(cfg.oracle) > 0 {
		d, err := loadOracleWithPages(cfg.oracle, cfg.start, cfg.end, cfg.leaguepedia)
		if err != nil {
			return err
		}
		fmt.Fprintln(os.Stderr, d.summary())
		switch {
		case len(d.games) == 0:
			return fmt.Errorf("oracle: no complete games inside %s..%s", cfg.start.Format(time.DateOnly), cfg.end.Format(time.DateOnly))
		case len(d.players) > cfg.users, len(d.leagues) >= cfg.servers, len(d.games) > cfg.matches:
			return fmt.Errorf("oracle: real data (%d players, %d leagues, %d games) exceeds the seed volumes", len(d.players), len(d.leagues), len(d.games))
		}
		g.real = d
		if cfg.calibration != "none" {
			g.cfg.start = time.UnixMilli(d.games[0].ms).UTC()
			g.cfg.end = time.UnixMilli(d.games[len(d.games)-1].ms).UTC().Add(time.Second)
			if g.cfg.end.Sub(g.cfg.start) < 24*time.Hour {
				g.cfg.end = g.cfg.start.Add(24 * time.Hour)
			}
		}
		if err = writeSourceReport(cfg, d); err != nil {
			return err
		}
	}
	steps := []struct {
		name string
		fn   func() error
	}{
		{"users", g.genUsers},
		{"servers", g.genServers},
		{"channels", g.genChannels},
		{"matches", g.genMatches},
		{"messages", g.genMessages},
	}
	for _, st := range steps {
		t := time.Now()
		if err := st.fn(); err != nil {
			return fmt.Errorf("%s: %w", st.name, err)
		}
		fmt.Fprintf(os.Stderr, "%-9s %s\n", st.name, time.Since(t).Round(time.Millisecond))
	}
	return nil
}

// table is a buffered CSV writer for one COPY file.
type table struct {
	f *os.File
	b *bufio.Writer
	w *csv.Writer
}

func (g *seed) create(name string) (*table, error) {
	f, err := os.Create(filepath.Join(g.cfg.out, name+".csv"))
	if err != nil {
		return nil, err
	}
	b := bufio.NewWriterSize(f, 1<<20)
	return &table{f: f, b: b, w: csv.NewWriter(b)}, nil
}

func (t *table) row(cols ...string) error { return t.w.Write(cols) }

func (t *table) close() error {
	t.w.Flush()
	if err := t.w.Error(); err != nil {
		return err
	}
	if err := t.b.Flush(); err != nil {
		return err
	}
	return t.f.Close()
}

func closeAll(ts ...*table) error {
	for _, t := range ts {
		if err := t.close(); err != nil {
			return err
		}
	}
	return nil
}

func id(ms, worker, seq int64) int64 {
	v, err := snowflake.Pack(ms, worker, seq)
	if err != nil {
		panic(err) // inputs are generated inside the valid range
	}
	return v
}

func i64(v int64) string { return strconv.FormatInt(v, 10) }
func ts(ms int64) string { return time.UnixMilli(ms).UTC().Format("2006-01-02 15:04:05.000+00") }

var syllables = []string{"ka", "ri", "zen", "vo", "lu", "mar", "thi", "sa", "dor", "qu", "el", "nyx", "ba", "ro", "fi", "ux", "tal", "mo", "gri", "shen"}

// vocabulary returns n distinct lowercase words: real champion and team names
// first (so they are the most frequent under Zipf), then generated words.
func vocabulary(n int) []string {
	words := slices.Clone(gameWords)
	seen := make(map[string]bool, n)
	for _, w := range words {
		seen[w] = true
	}
	for i := 0; len(words) < n; i++ {
		var sb strings.Builder
		for k := i; ; k /= len(syllables) {
			sb.WriteString(syllables[k%len(syllables)])
			if k < len(syllables) {
				break
			}
		}
		if w := sb.String(); !seen[w] {
			seen[w] = true
			words = append(words, w)
		}
	}
	return words[:n]
}

func (g *seed) genUsers() error {
	t, err := g.create("users")
	if err != nil {
		return err
	}
	base := g.cfg.start.AddDate(-1, 0, 0).UnixMilli()
	g.userIDs = make([]int64, g.cfg.users)
	g.userName = make([]string, g.cfg.users)
	nReal := g.realPlayers()
	for i := range g.cfg.users {
		g.userIDs[i] = id(base+int64(i)*1000, workerUser, 0)
		synthetic := i >= nReal
		if synthetic {
			g.userName[i] = fmt.Sprintf("%s%s%d", titleWord(g.r), titleWord(g.r), i)
		} else {
			g.userName[i] = g.real.players[i].name // user index == real player index
		}
		if err := t.row(i64(g.userIDs[i]), g.userName[i], strconv.FormatBool(synthetic)); err != nil {
			return err
		}
	}
	return t.close()
}

func (g *seed) realPlayers() int {
	if g.real == nil {
		return 0
	}
	return len(g.real.players)
}

func (g *seed) realLeagues() int {
	if g.real == nil {
		return 0
	}
	return len(g.real.leagues)
}

func titleWord(r *rand.Rand) string {
	w := gameWords[r.IntN(len(gameWords))]
	return strings.ToUpper(w[:1]) + w[1:]
}

// genServers writes servers and memberships. Real leagues come first, with the
// players who played there as members. Community server sizes follow a Zipf-like
// power law with the largest at largestServer and about 800k memberships in total.
func (g *seed) genServers() error {
	st, err := g.create("servers")
	if err != nil {
		return err
	}
	mt, err := g.create("server_members")
	if err != nil {
		return err
	}
	base := g.cfg.start.AddDate(-1, 0, 0).UnixMilli()
	perm := make([]int32, g.cfg.users)
	for i := range perm {
		perm[i] = int32(i)
	}
	g.servers = make([]server, g.cfg.servers)
	joinSpan := g.cfg.start.UnixMilli() - base
	nLeagues := g.realLeagues()
	for i := range g.servers {
		s := &g.servers[i]
		s.id = id(base+int64(i)*1000, workerServer, 0)
		if i < nLeagues {
			s.real, s.name = true, sourceDisplayName(g.real.leagues[i])
			s.members = g.real.members[i] // user index == real player index
		} else {
			c := i - nLeagues // community rank keeps the power law independent of the league count
			size := int(float64(g.cfg.largestServer) * math.Pow(float64(c+1), -g.cfg.membershipSkew))
			size = min(max(size, g.cfg.minServer), g.cfg.users)
			// Partial Fisher-Yates: a uniform sample of size distinct users.
			for j := range size {
				k := j + g.r.IntN(len(perm)-j)
				perm[j], perm[k] = perm[k], perm[j]
			}
			s.name = fmt.Sprintf("%s %s %d", titleWord(g.r), communityKinds[g.r.IntN(len(communityKinds))], c+1)
			s.members = slices.Clone(perm[:size])
			slices.Sort(s.members)
		}
		// v=4 softens the head: a few regulars talk most, but not one user.
		s.chatter = rand.NewZipf(g.r, 1.2, 4, uint64(len(s.members)-1))
		if err := st.row(i64(s.id), s.name, strconv.FormatBool(!s.real)); err != nil {
			return err
		}
		for _, u := range s.members {
			if err := mt.row(i64(s.id), i64(g.userIDs[u]), ts(base+g.r.Int64N(joinSpan))); err != nil {
				return err
			}
		}
	}
	return closeAll(st, mt)
}

var channelNames = []string{"general", "match-results", "scrims", "draft-talk", "clips", "lfg", "patch-notes", "off-topic"}

func (g *seed) genChannels() error {
	t, err := g.create("channels")
	if err != nil {
		return err
	}
	base := g.cfg.start.AddDate(-1, 0, 0).UnixMilli()
	for si := range g.servers {
		s := &g.servers[si]
		count := 2 + len(s.members)/100
		for c := range count {
			name := channelNames[0]
			if c < len(channelNames) {
				name = channelNames[c]
			} else {
				name = fmt.Sprintf("%s-%d", channelNames[g.r.IntN(len(channelNames))], c)
			}
			ch := channel{id: id(base+int64(len(g.channels))*10, workerChannel, 0), server: int32(si), name: name}
			category := "Text"
			if c%3 == 2 {
				category = "" // NULL category
			}
			s.chans = append(s.chans, int32(len(g.channels)))
			g.channels = append(g.channels, ch)
			if err := t.row(i64(ch.id), i64(s.id), ch.name, category); err != nil {
				return err
			}
		}
	}
	return t.close()
}

type match struct {
	ms     int64
	server int32
	real   int32 // index into realData.games, or -1 for a synthetic match
}

// genMatches takes every real game as a match in its league server, spreads the
// synthetic remainder across community servers in proportion to membership,
// then replays Elo per server in time order through the shared api/elo package.
func (g *seed) genMatches() error {
	nLeagues := g.realLeagues()
	ms := make([]match, 0, g.cfg.matches)
	if g.real != nil {
		for i, rg := range g.real.games {
			ms = append(ms, match{ms: rg.ms, server: rg.league, real: int32(i)})
		}
	}
	synthetic := g.cfg.matches - len(ms)
	total := 0
	for _, s := range g.servers[nLeagues:] {
		total += len(s.members)
	}
	span := g.cfg.end.UnixMilli() - g.cfg.start.UnixMilli()
	for si := nLeagues; si < len(g.servers); si++ {
		n := synthetic * len(g.servers[si].members) / total
		for range n {
			ms = append(ms, match{ms: g.cfg.start.UnixMilli() + g.r.Int64N(span), server: int32(si), real: -1})
		}
	}
	head := min(10, len(g.servers)-nLeagues)
	for len(ms) < g.cfg.matches { // rounding remainder goes to the largest community servers
		ms = append(ms, match{ms: g.cfg.start.UnixMilli() + g.r.Int64N(span), server: int32(nLeagues + len(ms)%head), real: -1})
	}
	slices.SortStableFunc(ms, func(a, b match) int { return cmp.Compare(a.ms, b.ms) })

	mt, err := g.create("matches")
	if err != nil {
		return err
	}
	rt, err := g.create("matches_raw")
	if err != nil {
		return err
	}
	pt, err := g.create("match_players")
	if err != nil {
		return err
	}
	rating := make([]map[int32]int, len(g.servers))
	for i := range rating {
		rating[i] = map[int32]int{}
	}
	var empirical *empiricalBootstrap
	if g.real != nil && g.cfg.calibration != "none" {
		empirical = newEmpiricalBootstrap(g)
	}
	mmr := func(si int32, u int32) int {
		if v, ok := rating[si][u]; ok {
			return v
		}
		return elo.Start
	}
	type player struct {
		UserID    string `json:"user_id"`
		Team      int    `json:"team"`
		MMRBefore int    `json:"mmr_before"`
		MMRAfter  int    `json:"mmr_after"`
	}
	var seq, lastMs int64 = 0, -1
	picked := make([]int32, 0, 10)
	for _, m := range ms {
		if m.ms == lastMs {
			seq++
		} else {
			seq, lastMs = 0, m.ms
		}
		s := &g.servers[m.server]
		picked = picked[:0]
		var rg *realGame
		var sampled *realGame
		if m.real >= 0 {
			rg = &g.real.games[m.real]
			picked = append(append(picked, rg.blue[:]...), rg.red[:]...)
		}
		if rg == nil && empirical != nil {
			var mapped []int32
			sampled, mapped = empirical.next(m.server)
			picked = append(picked, mapped...)
		}
		for len(picked) < 10 {
			u := s.members[s.chatter.Uint64()]
			if !slices.Contains(picked, u) {
				picked = append(picked, u)
			}
		}
		t1, t2 := make([]int, 5), make([]int, 5)
		for i := range 5 {
			t1[i], t2[i] = mmr(m.server, picked[i]), mmr(m.server, picked[5+i])
		}
		winner := 2
		if rg != nil {
			winner = rg.winner // team 1 is blue side
		} else if sampled != nil {
			winner = sampled.winner
		} else if g.r.Float64() < elo.Expected(mean(t1), mean(t2)) {
			winner = 1
		}
		n1, n2, err := elo.Apply(t1, t2, winner)
		if err != nil {
			return err
		}
		mid := id(m.ms, workerMatch, seq)
		key := "seed-" + i64(mid)
		players := make([]player, 10)
		for i, u := range picked {
			team, before, after := 1, t1[i%5], n1[i%5]
			if i >= 5 {
				team, before, after = 2, t2[i-5], n2[i-5]
			}
			rating[m.server][u] = after
			players[i] = player{i64(g.userIDs[u]), team, before, after}
			if err := pt.row(i64(mid), i64(g.userIDs[u]), strconv.Itoa(team), strconv.Itoa(before), strconv.Itoa(after)); err != nil {
				return err
			}
		}
		rawDoc := map[string]any{"winner": winner, "players": players}
		if sampled != nil {
			rawDoc["duration_seconds"] = sampled.duration
			rawDoc["calibration_source_game_id"] = sampled.key
			rawDoc["calibration_block"] = empirical.states[m.server].ordinal
			rawDoc["calibration_source_league"] = g.real.leagues[sampled.league]
			empirical.observe(m.server, picked, winner, sampled.duration)
		}
		synth, source, gameKey := "true", "synthetic", ""
		if rg != nil {
			synth, source, gameKey = "false", "oracles_elixir", rg.key
			rawDoc["league"], rawDoc["gameid"] = s.name, rg.gameID
			rawDoc["duration_seconds"] = rg.duration
		}
		raw, err := json.Marshal(rawDoc)
		if err != nil {
			return err
		}
		if err := mt.row(i64(mid), i64(s.id), key, ts(m.ms), synth, source, gameKey); err != nil {
			return err
		}
		if err := rt.row(i64(mid), i64(s.id), s.name, key, ts(m.ms), synth, source, gameKey, string(raw)); err != nil {
			return err
		}
	}
	if err := closeAll(mt, rt, pt); err != nil {
		return err
	}

	// One rating per membership: players without matches stay at the start rating.
	nt, err := g.create("player_ratings")
	if err != nil {
		return err
	}
	st, err := g.create("player_stats_raw")
	if err != nil {
		return err
	}
	for si, s := range g.servers {
		synth := strconv.FormatBool(!s.real) // league ratings come from real games only
		for _, u := range s.members {
			v := strconv.Itoa(mmr(int32(si), u))
			if err := nt.row(i64(s.id), i64(g.userIDs[u]), v, synth); err != nil {
				return err
			}
			if err := st.row(i64(s.id), i64(g.userIDs[u]), s.name, g.userName[u], v, synth); err != nil {
				return err
			}
		}
	}
	if err := closeAll(nt, st); err != nil {
		return err
	}
	if empirical != nil {
		return empirical.save(rating)
	}
	return nil
}

func mean(v []int) float64 {
	sum := 0
	for _, x := range v {
		sum += x
	}
	return float64(sum) / float64(len(v))
}

type message struct {
	ms     int64
	ch     int32
	author int32
}

// genMessages picks channels by Zipf-skewed activity and authors by per-server
// chattiness, orders messages by time so Snowflake IDs follow created_at, and
// draws content from the Zipf vocabulary.
func (g *seed) genMessages() error {
	order := g.r.Perm(len(g.channels)) // activity rank -> channel
	pick := rand.NewZipf(g.r, g.cfg.channelSkew, 1, uint64(len(g.channels)-1))
	span := g.cfg.end.UnixMilli() - g.cfg.start.UnixMilli()
	msgs := make([]message, g.cfg.messages)
	for i := range msgs {
		ch := int32(order[pick.Uint64()])
		s := &g.servers[g.channels[ch].server]
		msgs[i] = message{
			ms:     g.cfg.start.UnixMilli() + g.r.Int64N(span),
			ch:     ch,
			author: s.members[s.chatter.Uint64()],
		}
	}
	slices.SortStableFunc(msgs, func(a, b message) int { return cmp.Compare(a.ms, b.ms) })

	nt, err := g.create("messages")
	if err != nil {
		return err
	}
	rt, err := g.create("messages_raw")
	if err != nil {
		return err
	}
	words := rand.NewZipf(g.r, g.cfg.vocabSkew, 2, uint64(len(g.vocab)-1))
	var sb strings.Builder
	var seq, lastMs int64 = 0, -1
	for _, m := range msgs {
		if m.ms == lastMs {
			seq++
		} else {
			seq, lastMs = 0, m.ms
		}
		mid := id(m.ms, workerMessage, seq)
		sb.Reset()
		for w := range 3 + g.r.IntN(18) {
			if w > 0 {
				sb.WriteByte(' ')
			}
			sb.WriteString(g.vocab[words.Uint64()])
		}
		ch := g.channels[m.ch]
		s := &g.servers[ch.server]
		content, created := sb.String(), ts(m.ms)
		if err := nt.row(i64(ch.id), i64(mid), i64(g.userIDs[m.author]), content, created); err != nil {
			return err
		}
		if err := rt.row(i64(ch.id), i64(mid), i64(s.id), i64(g.userIDs[m.author]), ch.name, s.name, g.userName[m.author], content, created); err != nil {
			return err
		}
	}
	return closeAll(nt, rt)
}
