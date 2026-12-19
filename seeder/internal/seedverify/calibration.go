package seedverify

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type sourceFact struct {
	winner, duration, index int
	league                  int64
	players                 [10]int64
}
type mappingState struct {
	ordinal, last, end int
	league             int64
	mapping, reverse   map[int64]int64
}

func verifyCalibration(dir string, facts map[string]sourceFact, leagueGames map[int64]int, members map[int64]int, synthetic map[int64]bool) (int64, error) {
	data, err := os.ReadFile(filepath.Join(dir, "CALIBRATION.json"))
	if err != nil {
		return 0, err
	}
	var profile struct {
		Matches   int64 `json:"generated_matches"`
		Started   int   `json:"blocks_started"`
		Completed int   `json:"blocks_completed"`
		Partial   int   `json:"partial_terminal_blocks"`
		Fallback  int   `json:"single_game_fallback_blocks"`
	}
	if err = json.Unmarshal(data, &profile); err != nil {
		return 0, err
	}
	r, err := open(dir, "matches_raw")
	if err != nil {
		return 0, err
	}
	defer func() { _ = r.f.Close() }()
	states := map[int64]*mappingState{}
	started, completed, fallback := 0, 0, 0
	var checked int64
	for {
		row, e := r.next()
		if e == io.EOF {
			break
		}
		if e != nil || len(row) != 9 {
			return 0, fmt.Errorf("invalid match CSV in calibration pass")
		}
		if row[5] != "true" {
			continue
		}
		var game struct {
			Winner   int    `json:"winner"`
			Duration int    `json:"duration_seconds"`
			Source   string `json:"calibration_source_game_id"`
			Block    int    `json:"calibration_block"`
			Players  []struct {
				User string `json:"user_id"`
			} `json:"players"`
		}
		if e = json.Unmarshal([]byte(row[8]), &game); e != nil {
			return 0, e
		}
		fact, ok := facts[game.Source]
		server, e := id(row[1])
		if e != nil || !ok || fact.duration <= 0 || game.Winner != fact.winner || game.Duration != fact.duration || len(game.Players) != 10 || game.Block <= 0 {
			return 0, fmt.Errorf("generated outcome/duration does not reference a real source game")
		}
		state := states[server]
		if state == nil || game.Block != state.ordinal {
			if state != nil && (game.Block != state.ordinal+1 || state.last != state.end) {
				return 0, fmt.Errorf("nonterminal bootstrap block was truncated")
			}
			if state == nil && game.Block != 1 {
				return 0, fmt.Errorf("bootstrap blocks must start at one")
			}
			fit := false
			for league, n := range members {
				if !synthetic[league] && n <= members[server] {
					fit = true
					break
				}
			}
			end := fact.index
			if fit {
				if members[fact.league] > members[server] || fact.index != 0 {
					return 0, fmt.Errorf("invalid full-league bootstrap selection")
				}
				end = leagueGames[fact.league] - 1
			} else {
				fallback++
			}
			state = &mappingState{ordinal: game.Block, last: fact.index - 1, end: end, league: fact.league, mapping: map[int64]int64{}, reverse: map[int64]int64{}}
			states[server] = state
			started++
		}
		if fact.league != state.league || fact.index != state.last+1 {
			return 0, fmt.Errorf("source chronology/streak sequence changed within block")
		}
		for i, p := range game.Players {
			u, e := id(p.User)
			source := fact.players[i]
			if e != nil {
				return 0, e
			}
			if old, ok := state.mapping[source]; ok && old != u {
				return 0, fmt.Errorf("source player mapping changed inside block")
			}
			if old, ok := state.reverse[u]; ok && old != source {
				return 0, fmt.Errorf("bootstrap player mapping is not injective")
			}
			state.mapping[source], state.reverse[u] = u, source
		}
		state.last = fact.index
		if state.last == state.end {
			completed++
		}
		checked++
	}
	partial := 0
	for _, s := range states {
		if s.last != s.end {
			partial++
		}
	}
	if checked != profile.Matches || started != profile.Started || completed != profile.Completed || partial != profile.Partial || fallback != profile.Fallback {
		return 0, fmt.Errorf("calibration block audit differs from metadata")
	}
	return checked, nil
}
