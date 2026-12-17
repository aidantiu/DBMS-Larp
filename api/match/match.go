// Package match applies one ten-player result in a single transaction
// (spec "Correctness and safety rules", JC's "Match transaction for Daniel"):
//
//  1. claim the Idempotency-Key in the shared ledger; a repeated key replays
//     the stored result, and a different payload under the same key is a conflict
//  2. take the per-server rating lock before any rating row lock; it is a no-op
//     until the database is physically at A11, whatever the request's step
//  3. lock the ten rating rows in ascending user ID (no deadlocks)
//  4. Elo through the shared api/elo package, then match, players and ratings
//  5. post the #match-results summary, store the full response in the ledger
//  6. commit, then acknowledge
package match

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/aidantiu/DBMS-Larp/api/elo"
	"github.com/aidantiu/DBMS-Larp/api/model"
	"github.com/aidantiu/DBMS-Larp/api/rank"
)

// Request is the POST /matches body.
type Request struct {
	ServerID string     `json:"server_id"`
	Teams    [][]string `json:"teams"`
	Winner   int        `json:"winner"`
}

// Player is one row of the result.
type Player struct {
	UserID    string `json:"user_id"`
	Team      int    `json:"team"`
	MMRBefore int    `json:"mmr_before"`
	MMRAfter  int    `json:"mmr_after"`
}

// Result is the committed response, stored verbatim for replays.
type Result struct {
	ID             string                `json:"id"`
	ServerID       string                `json:"server_id"`
	CreatedAt      time.Time             `json:"created_at"`
	Players        []Player              `json:"players"`
	SummaryMessage model.MessageResponse `json:"summary_message"`
}

// Errors the handler maps to HTTP status codes.
var (
	ErrInvalid  = errors.New("invalid match")            // 400
	ErrNotFound = errors.New("not found")                // 404
	ErrConflict = errors.New("idempotency key conflict") // 409
)

// IDs generates Snowflake IDs.
type IDs interface {
	Generate() (int64, error)
}

// Beginner starts a transaction (a pooled or per-request connection).
type Beginner interface {
	Begin(ctx context.Context) (pgx.Tx, error)
}

var idPattern = regexp.MustCompile(`^[1-9][0-9]{0,18}$`)

type parsed struct {
	server int64
	teams  [2][]int64
	winner int
	sorted []int64 // all ten, ascending
}

func parseID(s string) (int64, error) {
	if !idPattern.MatchString(s) {
		return 0, fmt.Errorf("%w: bad id %q", ErrInvalid, s)
	}
	v, err := strconv.ParseInt(s, 10, 64)
	if err != nil {
		return 0, fmt.Errorf("%w: id %q out of range", ErrInvalid, s)
	}
	return v, nil
}

// Validate checks shape only: two teams of five distinct IDs and winner 1 or 2.
// Membership is checked against the database inside the transaction.
func (r Request) Validate() (parsed, error) {
	var p parsed
	var err error
	if p.server, err = parseID(r.ServerID); err != nil {
		return p, err
	}
	if r.Winner != 1 && r.Winner != 2 {
		return p, fmt.Errorf("%w: winner must be 1 or 2", ErrInvalid)
	}
	if len(r.Teams) != 2 {
		return p, fmt.Errorf("%w: need exactly two teams", ErrInvalid)
	}
	for t, team := range r.Teams {
		if len(team) != elo.TeamSize {
			return p, fmt.Errorf("%w: team %d needs %d players", ErrInvalid, t+1, elo.TeamSize)
		}
		for _, s := range team {
			id, err := parseID(s)
			if err != nil {
				return p, err
			}
			p.teams[t] = append(p.teams[t], id)
			p.sorted = append(p.sorted, id)
		}
	}
	slices.Sort(p.sorted)
	if len(slices.Compact(slices.Clone(p.sorted))) != 2*elo.TeamSize {
		return p, fmt.Errorf("%w: a player appears twice", ErrInvalid)
	}
	p.winner = r.Winner
	return p, nil
}

// Ingest runs the whole match transaction. replay is true when the key was
// already committed with the same payload and res is the original result.
func Ingest(ctx context.Context, db Beginner, ids IDs, step, key string, req Request) (res Result, replay bool, err error) {
	p, err := req.Validate()
	if err != nil {
		return res, false, err
	}
	if key == "" || len(key) > 255 {
		return res, false, fmt.Errorf("%w: Idempotency-Key must be 1 to 255 characters", ErrInvalid)
	}
	raw := rank.Raw(step)
	if _, err := rank.New(nil, step); err != nil {
		return res, false, err // A12/A13: no silent fallback
	}

	tx, err := db.Begin(ctx)
	if err != nil {
		return res, false, err
	}
	defer func() { _ = tx.Rollback(context.WithoutCancel(ctx)) }()

	reqJSON, _ := json.Marshal(req)
	var claimed string
	err = tx.QueryRow(ctx, qClaim, key, reqJSON).Scan(&claimed)
	if errors.Is(err, pgx.ErrNoRows) {
		return replayKey(ctx, tx, key, req)
	}
	if err != nil {
		return res, false, err
	}

	// Every step: an A6-A10 request against an A11 database still needs the lock.
	if _, err := tx.Exec(ctx, qServerLock, p.server); err != nil {
		return res, false, err
	}

	var channelID int64
	if err := tx.QueryRow(ctx, qResultsChannel, p.server).Scan(&channelID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return res, false, fmt.Errorf("%w: server has no #match-results channel", ErrNotFound)
		}
		return res, false, err
	}

	lockSQL, updateSQL, matchSQL, playerSQL, messageSQL := qLockSQL, qUpdateSQL, qMatchSQL, qPlayerSQL, qMessageSQL
	if raw {
		lockSQL, updateSQL, matchSQL, playerSQL, messageSQL = qLockRaw, qUpdateRaw, qMatchRaw, qPlayerRaw, qMessageRaw
	}

	before, err := lockRatings(ctx, tx, lockSQL, p.server, p.sorted)
	if err != nil {
		return res, false, err
	}
	if len(before) != len(p.sorted) {
		return res, false, fmt.Errorf("%w: every player must be a rated member of the server", ErrNotFound)
	}

	var mmr [2][]int
	for t := range 2 {
		for _, id := range p.teams[t] {
			mmr[t] = append(mmr[t], before[id])
		}
	}
	new1, new2, err := elo.Apply(mmr[0], mmr[1], p.winner)
	if err != nil {
		return res, false, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	after := make(map[int64]int, len(p.sorted))
	for i, id := range p.teams[0] {
		after[id] = new1[i]
	}
	for i, id := range p.teams[1] {
		after[id] = new2[i]
	}

	matchID, err := ids.Generate()
	if err != nil {
		return res, false, err
	}
	now := time.Now().UTC().Truncate(time.Microsecond) // Postgres timestamptz precision
	if err := one(tx.Exec(ctx, matchSQL, matchID, p.server, key, now, true, "synthetic", nil)); err != nil {
		return res, false, notFoundIfNone(err, "server")
	}
	team := make(map[int64]int, len(p.sorted))
	for t := range 2 {
		for _, id := range p.teams[t] {
			team[id] = t + 1
		}
	}
	for _, id := range p.sorted { // same ascending order as the row locks
		if err := one(tx.Exec(ctx, playerSQL, matchID, id, team[id], before[id], after[id])); err != nil {
			return res, false, err
		}
		if err := one(tx.Exec(ctx, updateSQL, p.server, id, after[id])); err != nil {
			return res, false, err
		}
	}

	// The summary is posted by the first listed player of the winning team,
	// who is always a server member.
	author := p.teams[p.winner-1][0]
	delta := new1[0] - mmr[0][0]
	content := fmt.Sprintf("Match %d: team %d won. Team 1 %+d MMR, team 2 %+d MMR.", matchID, p.winner, delta, -delta)
	msgID, err := ids.Generate()
	if err != nil {
		return res, false, err
	}
	msg := model.MessageResponse{}
	var mID, mChan, mAuthor int64
	err = tx.QueryRow(ctx, messageSQL, channelID, msgID, author, content, now).
		Scan(&mID, &mChan, &mAuthor, &msg.Content, &msg.CreatedAt)
	if err != nil {
		return res, false, notFoundIfNone(err, "summary channel")
	}
	msg.ID, msg.ChannelID = strconv.FormatInt(mID, 10), strconv.FormatInt(mChan, 10)
	msg.CreatedAt = msg.CreatedAt.UTC()

	svc, _ := rank.New(tx, step)
	r, _, err := svc.RankOf(ctx, p.server, author)
	if err != nil {
		return res, false, err
	}
	var name string
	if err := tx.QueryRow(ctx, QUserName, author).Scan(&name); err != nil {
		return res, false, err
	}
	msg.Author = model.Author{ID: strconv.FormatInt(author, 10), Name: name, Rank: int(r.Rank), MMR: r.MMR}

	res = Result{
		ID:             strconv.FormatInt(matchID, 10),
		ServerID:       strconv.FormatInt(p.server, 10),
		CreatedAt:      now,
		SummaryMessage: msg,
	}
	for t := range 2 {
		for _, id := range p.teams[t] {
			res.Players = append(res.Players, Player{
				UserID: strconv.FormatInt(id, 10), Team: t + 1, MMRBefore: before[id], MMRAfter: after[id],
			})
		}
	}
	resJSON, _ := json.Marshal(res)
	var stored []byte
	if err := tx.QueryRow(ctx, qComplete, key, resJSON).Scan(&stored); err != nil {
		return res, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return res, false, err
	}
	return res, false, nil
}

// replayKey runs as its own statement after the claim, so READ COMMITTED sees
// the other transaction's committed result (the claim waited for it).
func replayKey(ctx context.Context, tx pgx.Tx, key string, req Request) (Result, bool, error) {
	var storedReq, storedRes []byte
	if err := tx.QueryRow(ctx, qReplay, key).Scan(&storedReq, &storedRes); err != nil {
		return Result{}, false, err
	}
	var orig Request
	if err := json.Unmarshal(storedReq, &orig); err != nil || !reflect.DeepEqual(orig, req) {
		return Result{}, false, fmt.Errorf("%w: key was used for a different match", ErrConflict)
	}
	var res Result
	if err := json.Unmarshal(storedRes, &res); err != nil {
		return Result{}, false, err
	}
	return res, true, nil
}

func lockRatings(ctx context.Context, tx pgx.Tx, sql string, server int64, ids []int64) (map[int64]int, error) {
	rows, err := tx.Query(ctx, sql, server, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[int64]int, len(ids))
	for rows.Next() {
		var id int64
		var m int
		if err := rows.Scan(&id, &m); err != nil {
			return nil, err
		}
		out[id] = m
	}
	return out, rows.Err()
}

var errNoRow = errors.New("statement changed no row")

// one checks that a write touched exactly one row.
func one(tag interface{ RowsAffected() int64 }, err error) error {
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return errNoRow
	}
	return nil
}

func notFoundIfNone(err error, what string) error {
	if errors.Is(err, errNoRow) || errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%w: %s", ErrNotFound, what)
	}
	return err
}
