// Package rank computes exact per-server ranks. Rank = 1 + the number of players
// in the same server ahead of you; "ahead" is higher MMR, then higher user ID.
//
// One Service exists per ablation step family (role 06 low-level design):
//
//	sqlNPlusOne  A0..A3   one player_rank query per distinct author
//	sqlWindow    A4..A10  one page_ranks window query per page
//	sqlBuckets   A11      page_ranks/player_rank over rating_buckets
//	redisZSet    A12+     not built yet: New returns ErrModeUnavailable
package rank

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"
)

// Rank is one player's exact position in a server.
type Rank struct {
	UserID int64
	MMR    int
	Rank   int64
}

// RankedPlayer is a leaderboard row.
type RankedPlayer struct {
	UserID int64
	Name   string
	MMR    int
	Rank   int64
}

// Service is what James Russel's page assembly and the leaderboard endpoints call.
type Service interface {
	// RanksFor ranks every listed player who has a rating in the server.
	// Players without one are absent from the map. From A4 this is one query.
	RanksFor(ctx context.Context, serverID int64, userIDs []int64) (map[int64]Rank, error)
	// RankOf ranks one player; ok is false if they have no rating in the server.
	RankOf(ctx context.Context, serverID, userID int64) (r Rank, ok bool, err error)
	// Top returns the first limit players in rank order.
	Top(ctx context.Context, serverID int64, limit int) ([]RankedPlayer, error)
}

// Querier is satisfied by *pgx.Conn, *pgxpool.Conn, *pgxpool.Pool and pgx.Tx.
type Querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// ErrModeUnavailable is returned for steps whose rank backend is not built (A12, A13).
var ErrModeUnavailable = errors.New("rank: Redis ranks (A12, A13) are not available yet")

// Kind names the implementation a step uses.
type Kind string

const (
	NPlusOne Kind = "sqlNPlusOne"
	Window   Kind = "sqlWindow"
	Buckets  Kind = "sqlBuckets"
	Redis    Kind = "redisZSet"
)

// Raw reports whether a step still reads the denormalized *_raw tables (A0..A5).
func Raw(step string) bool {
	switch step {
	case "A0", "A1", "A1b", "A2", "A3", "A4", "A5":
		return true
	}
	return false
}

// KindFor maps a resolved step ID to its implementation.
func KindFor(step string) (Kind, error) {
	switch step {
	case "A0", "A1", "A1b", "A2", "A3":
		return NPlusOne, nil
	case "A4", "A5", "A6", "A7", "A8", "A8b", "A10":
		return Window, nil
	case "A11":
		return Buckets, nil
	case "A12", "A13":
		return Redis, nil
	}
	return "", fmt.Errorf("rank: unknown step %q", step)
}

// New returns the Service for a step, reading through q (a pooled connection,
// a per-request connection in A0, or an open transaction).
func New(q Querier, step string) (Service, error) {
	k, err := KindFor(step)
	if err != nil {
		return nil, err
	}
	if k == Redis {
		return nil, ErrModeUnavailable
	}
	s := &sqlService{q: q, kind: k}
	switch {
	case Raw(step):
		s.one, s.page, s.top = playerRankRaw, pageRanksRaw, leaderboardRaw
	case k == Buckets:
		s.one, s.page, s.top = playerRankBuckets, pageRanksBuckets, leaderboardSQL
	default:
		s.one, s.page, s.top = playerRankSQL, pageRanksSQL, leaderboardSQL
	}
	return s, nil
}

type sqlService struct {
	q              Querier
	kind           Kind
	one, page, top string
}

func (s *sqlService) RanksFor(ctx context.Context, serverID int64, userIDs []int64) (map[int64]Rank, error) {
	ids := slices.Clone(userIDs)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	out := make(map[int64]Rank, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	if s.kind == NPlusOne {
		// The A0 baseline on purpose: one rank query per distinct author.
		for _, id := range ids {
			r, ok, err := s.RankOf(ctx, serverID, id)
			if err != nil {
				return nil, err
			}
			if ok {
				out[id] = r
			}
		}
		return out, nil
	}
	rows, err := s.q.Query(ctx, s.page, serverID, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r Rank
		if err := rows.Scan(&r.UserID, &r.MMR, &r.Rank); err != nil {
			return nil, err
		}
		out[r.UserID] = r
	}
	return out, rows.Err()
}

func (s *sqlService) RankOf(ctx context.Context, serverID, userID int64) (Rank, bool, error) {
	var r Rank
	err := s.q.QueryRow(ctx, s.one, serverID, userID).Scan(&r.UserID, &r.MMR, &r.Rank)
	if errors.Is(err, pgx.ErrNoRows) {
		return Rank{}, false, nil
	}
	return r, err == nil, err
}

func (s *sqlService) Top(ctx context.Context, serverID int64, limit int) ([]RankedPlayer, error) {
	rows, err := s.q.Query(ctx, s.top, serverID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]RankedPlayer, 0, limit)
	for rows.Next() {
		var p RankedPlayer
		if err := rows.Scan(&p.UserID, &p.Name, &p.MMR, &p.Rank); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}
