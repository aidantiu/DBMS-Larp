package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"

	"github.com/aidantiu/DBMS-Larp/api/elo"
)

type empiricalBlock struct {
	games   []realGame
	members []int32
}
type blockState struct {
	block       empiricalBlock
	at, ordinal int
	mapping     map[int32]int32
	used        map[int32]bool
	last        realGame
}
type streak struct {
	won bool
	n   int
}
type streakCounts struct {
	states map[string]streak
	hist   map[string]int
}

func newStreakCounts() *streakCounts {
	return &streakCounts{states: map[string]streak{}, hist: map[string]int{}}
}
func (s *streakCounts) add(key string, won bool) {
	v, ok := s.states[key]
	if ok && v.won == won {
		v.n++
	} else {
		if ok {
			s.hist[fmt.Sprintf("%t:%d", v.won, v.n)]++
		}
		v = streak{won, 1}
	}
	s.states[key] = v
}
func (s *streakCounts) summary() map[string]any {
	h := map[string]int{}
	for k, v := range s.hist {
		h[k] = v
	}
	for _, v := range s.states {
		h[fmt.Sprintf("%t:%d", v.won, v.n)]++
	}
	return map[string]any{"histogram_win_length": h, "right_censored_terminal_runs": len(s.states)}
}

type empiricalBootstrap struct {
	seed                                       *seed
	blocks                                     []empiricalBlock
	states                                     map[int32]*blockState
	started, completed, singleFallback, reused int
	durations                                  []int
	players, teams                             *streakCounts
}

func newEmpiricalBootstrap(g *seed) *empiricalBootstrap {
	e := &empiricalBootstrap{seed: g, states: map[int32]*blockState{}, players: newStreakCounts(), teams: newStreakCounts()}
	e.blocks = make([]empiricalBlock, len(g.real.leagues))
	for i := range e.blocks {
		e.blocks[i].members = g.real.members[i]
	}
	for _, game := range g.real.games {
		e.blocks[game.league].games = append(e.blocks[game.league].games, game)
	}
	return e
}
func (e *empiricalBootstrap) next(si int32) (*realGame, []int32) {
	g := e.seed
	s := &g.servers[si]
	state := e.states[si]
	if state == nil {
		state = &blockState{used: map[int32]bool{}}
		e.states[si] = state
	}
	if state.at >= len(state.block.games) {
		total := 0
		for _, b := range e.blocks {
			if len(b.members) <= len(s.members) {
				total += len(b.games)
			}
		}
		if total == 0 {
			game := g.real.games[g.r.IntN(len(g.real.games))]
			members := append(append([]int32{}, game.blue[:]...), game.red[:]...)
			slices.Sort(members)
			state.block = empiricalBlock{[]realGame{game}, members}
			e.singleFallback++
		} else {
			chosen := g.r.IntN(total)
			for _, b := range e.blocks {
				if len(b.members) > len(s.members) {
					continue
				}
				chosen -= len(b.games)
				if chosen < 0 {
					state.block = b
					break
				}
			}
		}
		perm := g.r.Perm(len(s.members))
		mapped := make([]int32, 0, len(s.members))
		for _, i := range perm {
			u := s.members[i]
			if !state.used[u] {
				mapped = append(mapped, u)
			}
		}
		for _, i := range perm {
			u := s.members[i]
			if state.used[u] {
				mapped = append(mapped, u)
			}
		}
		state.mapping = map[int32]int32{}
		for i, source := range state.block.members {
			target := mapped[i]
			state.mapping[source] = target
			if state.used[target] {
				e.reused++
			}
			state.used[target] = true
		}
		state.at = 0
		state.ordinal++
		e.started++
	}
	game := &state.block.games[state.at]
	state.at++
	state.last = *game
	if state.at == len(state.block.games) {
		e.completed++
	}
	players := make([]int32, 0, 10)
	for _, source := range append(append([]int32{}, game.blue[:]...), game.red[:]...) {
		players = append(players, state.mapping[source])
	}
	return game, players
}
func teamIdentity(game realGame, side int) string {
	if game.teams[side] != "" {
		return game.teams[side]
	}
	if side == 0 {
		return fmt.Sprint(game.blue)
	}
	return fmt.Sprint(game.red)
}
func (e *empiricalBootstrap) observe(si int32, players []int32, winner, duration int) {
	e.durations = append(e.durations, duration)
	state := e.states[si]
	for i, u := range players {
		e.players.add(fmt.Sprintf("%d:%d", si, u), (i < 5) == (winner == 1))
	}
	for side := 0; side < 2; side++ {
		e.teams.add(fmt.Sprintf("%d:%d:%s", si, state.ordinal, teamIdentity(state.last, side)), winner == side+1)
	}
}
func numericSummary(values []int) map[string]any {
	if len(values) == 0 {
		return map[string]any{"count": 0}
	}
	v := slices.Clone(values)
	slices.Sort(v)
	avg := mean(v)
	variance := 0.0
	for _, x := range v {
		variance += math.Pow(float64(x)-avg, 2)
	}
	at := func(p float64) int { return v[int(math.Round(float64(len(v)-1)*p))] }
	histogram := map[string]int{}
	for _, x := range v {
		histogram[strconv.Itoa(x)]++
	}
	return map[string]any{"count": len(v), "mean": avg, "population_stddev": math.Sqrt(variance / float64(len(v))), "min": v[0], "p05": at(.05), "p25": at(.25), "median": at(.5), "p75": at(.75), "p95": at(.95), "max": v[len(v)-1], "histogram": histogram}
}
func durationKS(a, b []int) any {
	if len(a) == 0 || len(b) == 0 {
		return nil
	}
	x, y := slices.Clone(a), slices.Clone(b)
	slices.Sort(x)
	slices.Sort(y)
	i, j := 0, 0
	ks := 0.0
	for i < len(x) || j < len(y) {
		value := int(^uint(0) >> 1)
		if i < len(x) {
			value = x[i]
		}
		if j < len(y) && y[j] < value {
			value = y[j]
		}
		for i < len(x) && x[i] <= value {
			i++
		}
		for j < len(y) && y[j] <= value {
			j++
		}
		ks = math.Max(ks, math.Abs(float64(i)/float64(len(x))-float64(j)/float64(len(y))))
	}
	return ks
}
func sourceHash(path string) (map[string]any, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	n, err := io.Copy(h, f)
	return map[string]any{"file": filepath.Base(path), "bytes": n, "sha256": hex.EncodeToString(h.Sum(nil))}, err
}

func writeSourceReport(cfg config, d *realData) error {
	teams := map[string]bool{}
	missingTeams := 0
	for _, game := range d.games {
		for _, team := range game.teams {
			if team == "" {
				missingTeams++
			} else {
				teams[team] = true
			}
		}
	}
	sources := []map[string]any{}
	for _, path := range append(append([]string{}, cfg.oracle...), cfg.leaguepedia...) {
		h, err := sourceHash(path)
		if err != nil {
			return err
		}
		sources = append(sources, h)
	}
	data := map[string]any{"version": 1, "identity_policy": "complete 5v5 roles; Oracle ID, optionally unambiguous cached Leaguepedia page; no display-name identity", "game_namespace": "league:source-year:gameid", "source_year_calendar_differences": d.sourceYearDifferences, "sources": sources, "accepted_games": len(d.games), "players": len(d.players), "teams": len(teams), "team_sides_without_metadata": missingTeams, "leagues": len(d.leagues), "rejected_games": d.rejected, "outside_window": d.outRange, "fallback_rows": d.fallbackRows, "players_with_multiple_handles": d.aliasChanges, "window_start": cfg.start, "window_end_exclusive": cfg.end}
	b, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(cfg.out, "SOURCES.json"), append(b, '\n'), 0600)
}
func (e *empiricalBootstrap) save(rating []map[int32]int) error {
	g, d := e.seed, e.seed.real
	sourcePlayers, sourceTeams := newStreakCounts(), newStreakCounts()
	sourceDurations := make([]int, 0, len(d.games))
	replay := make([]map[int32]int, len(d.leagues))
	for i := range replay {
		replay[i] = map[int32]int{}
	}
	for _, game := range d.games {
		sourceDurations = append(sourceDurations, game.duration)
		s := replay[game.league]
		a, b := make([]int, 5), make([]int, 5)
		for i := 0; i < 5; i++ {
			v, ok := s[game.blue[i]]
			if !ok {
				v = 1500
			}
			a[i] = v
			v, ok = s[game.red[i]]
			if !ok {
				v = 1500
			}
			b[i] = v
		}
		na, nb, err := elo.Apply(a, b, game.winner)
		if err != nil {
			return err
		}
		for i := 0; i < 5; i++ {
			s[game.blue[i]], s[game.red[i]] = na[i], nb[i]
			sourcePlayers.add(fmt.Sprintf("%d:%d", game.league, game.blue[i]), game.winner == 1)
			sourcePlayers.add(fmt.Sprintf("%d:%d", game.league, game.red[i]), game.winner == 2)
		}
		for side := 0; side < 2; side++ {
			sourceTeams.add(fmt.Sprintf("%d:%s", game.league, teamIdentity(game, side)), game.winner == side+1)
		}
	}
	sourceRatings := []int{}
	for _, s := range replay {
		for _, v := range s {
			sourceRatings = append(sourceRatings, v)
		}
	}
	generatedRatings := []int{}
	inactive := 0
	for si, s := range g.servers {
		if s.real {
			continue
		}
		inactive += len(s.members) - len(rating[si])
		for _, v := range rating[si] {
			generatedRatings = append(generatedRatings, v)
		}
	}
	allGenerated := slices.Clone(generatedRatings)
	for i := 0; i < inactive; i++ {
		allGenerated = append(allGenerated, 1500)
	}
	sources := []map[string]any{}
	for _, path := range append(append([]string{}, g.cfg.oracle...), g.cfg.leaguepedia...) {
		h, err := sourceHash(path)
		if err != nil {
			return err
		}
		sources = append(sources, h)
	}
	data := map[string]any{"version": 1, "method": "chronological league-block bootstrap; source games weighted by league game count among histories fitting membership", "seed": g.cfg.seed, "sources": sources, "synthetic_calendar_start": g.cfg.start, "synthetic_calendar_end_exclusive": g.cfg.end, "minimum_synthetic_calendar_hours": 24,
		"summary_conventions": "Quantiles use sorted index round(p*(n-1)); SD is population SD. Streak histogram keys are <won boolean>:<run length>. Duration KS is a descriptive maximum CDF gap, not a significance test on independent samples.",
		"accepted_real_games": len(d.games), "real_players": len(d.players), "real_leagues": len(d.leagues), "rejected_games": d.rejected, "outside_window": d.outRange, "leaguepedia_fallback_rows": d.fallbackRows, "players_with_multiple_handles": d.aliasChanges,
		"blocks_started": e.started, "blocks_completed": e.completed, "partial_terminal_blocks": e.started - e.completed, "single_game_fallback_blocks": e.singleFallback, "reused_member_assignments": e.reused, "generated_matches": len(e.durations), "generated_inactive_memberships": inactive,
		"source_duration_seconds": numericSummary(sourceDurations), "generated_duration_seconds": numericSummary(e.durations), "duration_ks_distance": durationKS(sourceDurations, e.durations),
		"source_active_rating": numericSummary(sourceRatings), "generated_active_rating": numericSummary(generatedRatings), "generated_all_rating": numericSummary(allGenerated), "source_player_streaks": sourcePlayers.summary(), "source_team_streaks": sourceTeams.summary(), "generated_player_streaks": e.players.summary(), "generated_team_streaks_within_blocks": e.teams.summary(),
		"limitations": "First blocks reproduce source Elo trajectories for fresh mapped users. Truncation, member reuse and different match/member density change final marginal distributions. All ratings start at 1500 and replay shared Elo; no rating reset or injected starting spread. Streak terminal runs are right-censored, including block boundaries. No claim of exact marginal fit or independent match samples."}
	b, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(g.cfg.out, "CALIBRATION.json"), append(b, '\n'), 0600)
}
