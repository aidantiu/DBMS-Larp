// Package elo is the one Elo function shared by live match ingestion (api)
// and the historical replay in Ethan's seeder. Both must import this package
// so replayed and live ratings can never drift apart.
//
// Rules (spec "Leaderboard data"): every player starts at 1,500, K = 32, and
// each team is rated by its average MMR. Every player on a team moves by the
// same whole-number delta, and the losing team moves by exactly the negative
// of the winners' delta, so the sum of all ratings in a match is preserved.
package elo

import (
	"errors"
	"math"
)

const (
	// Start is the MMR of a player with no rated matches in a server.
	Start = 1500
	// K is the maximum change per match.
	K = 32
	// TeamSize is the number of players per team in a match.
	TeamSize = 5
)

// ErrTeams reports teams of the wrong size or an invalid winner.
var ErrTeams = errors.New("elo: need two teams of five and winner 1 or 2")

// Expected is the probability that a side rated a beats a side rated b.
func Expected(a, b float64) float64 {
	return 1 / (1 + math.Pow(10, (b-a)/400))
}

// Delta is the change applied to every player on team 1 (team 2 gets -Delta),
// given both teams' current ratings and the one-based winner.
func Delta(team1, team2 []int, winner int) (int, error) {
	if len(team1) != TeamSize || len(team2) != TeamSize || (winner != 1 && winner != 2) {
		return 0, ErrTeams
	}
	e1 := Expected(average(team1), average(team2))
	score := 0.0
	if winner == 1 {
		score = 1
	}
	// math.Round rounds half away from zero, so a 50/50 match gives exactly +-16.
	return int(math.Round(K * (score - e1))), nil
}

// Apply returns the new ratings for both teams, in the same order as given.
func Apply(team1, team2 []int, winner int) (new1, new2 []int, err error) {
	d, err := Delta(team1, team2, winner)
	if err != nil {
		return nil, nil, err
	}
	new1 = make([]int, len(team1))
	new2 = make([]int, len(team2))
	for i, m := range team1 {
		new1[i] = m + d
	}
	for i, m := range team2 {
		new2[i] = m - d
	}
	return new1, new2, nil
}

func average(team []int) float64 {
	sum := 0
	for _, m := range team {
		sum += m
	}
	return float64(sum) / float64(len(team))
}
