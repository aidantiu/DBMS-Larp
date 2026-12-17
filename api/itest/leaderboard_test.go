package itest

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/aidantiu/DBMS-Larp/api/elo"
	"github.com/aidantiu/DBMS-Larp/api/match"
	"github.com/aidantiu/DBMS-Larp/api/rank"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
)

// Everything A0..A10 can run on one database migrated to A8b: indexes change
// plans, not answers. A11 needs its own migration (bucket trigger and guard).
var preBucketMigrations = []string{"A2", "A5", "A6", "A7", "A8", "A8b"}

var preBucketSteps = []string{"A0", "A1", "A1b", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A8b", "A10"}

// checkRanks compares one step's Service with the Go reference on both servers.
func checkRanks(t *testing.T, pool *pgxpool.Pool, step string) {
	t.Helper()
	ctx := context.Background()
	svc, err := rank.New(pool, step)
	if err != nil {
		t.Fatal(err)
	}
	for _, server := range []int64{server1, server2} {
		ref := reference(t, pool, server, rank.Raw(step))
		byUser := make(map[int64]rank.Rank, len(ref))
		for _, r := range ref {
			byUser[r.UserID] = r
		}

		for _, limit := range []int{1, 100} {
			top, err := svc.Top(ctx, server, limit)
			if err != nil {
				t.Fatalf("%s Top: %v", step, err)
			}
			want := min(limit, len(ref))
			if len(top) != want {
				t.Fatalf("%s server %d Top(%d): %d rows, want %d", step, server, limit, len(top), want)
			}
			for i, p := range top {
				if p.UserID != ref[i].UserID || p.MMR != ref[i].MMR || p.Rank != ref[i].Rank || p.Name == "" {
					t.Fatalf("%s server %d Top row %d: got %+v, want %+v", step, server, i, p, ref[i])
				}
			}
		}

		// A page of 50 authors with duplicates and a non-member, like a channel page.
		r := rand.New(rand.NewPCG(uint64(server), 7))
		page := []int64{nonMember}
		for range 50 {
			page = append(page, ref[r.IntN(len(ref))].UserID)
		}
		got, err := svc.RanksFor(ctx, server, page)
		if err != nil {
			t.Fatalf("%s RanksFor: %v", step, err)
		}
		if _, ok := got[nonMember]; ok {
			t.Fatalf("%s: non-member got a rank", step)
		}
		for _, id := range page[1:] {
			if got[id] != byUser[id] {
				t.Fatalf("%s server %d RanksFor(%d): got %+v, want %+v", step, server, id, got[id], byUser[id])
			}
			one, ok, err := svc.RankOf(ctx, server, id)
			if err != nil || !ok || one != byUser[id] {
				t.Fatalf("%s server %d RankOf(%d): got %+v %v %v, want %+v", step, server, id, one, ok, err, byUser[id])
			}
		}
		if _, ok, err := svc.RankOf(ctx, server, nonMember); ok || err != nil {
			t.Fatalf("%s: RankOf(non-member) = %v, %v", step, ok, err)
		}
	}
}

// TestRankEquivalence: every step returns the reference ranks (role 06 "Equivalence").
func TestRankEquivalence(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	for _, step := range preBucketSteps {
		checkRanks(t, pool, step)
	}
	applyMigration(t, pool, "A11")
	checkRanks(t, pool, "A11")
}

func newMatch(server int64, players []int64, winner int) match.Request {
	req := match.Request{ServerID: fmt.Sprint(server), Winner: winner, Teams: [][]string{{}, {}}}
	for i, p := range players {
		req.Teams[i/5] = append(req.Teams[i/5], fmt.Sprint(p))
	}
	return req
}

func players(ns ...int) []int64 {
	out := make([]int64, len(ns))
	for i, n := range ns {
		out[i] = userID(n)
	}
	return out
}

func mmrOf(t *testing.T, pool *pgxpool.Pool, raw bool, server, user int64) int {
	table := "player_ratings"
	if raw {
		table = "player_stats_raw"
	}
	var m int
	if err := pool.QueryRow(context.Background(), "SELECT mmr FROM "+table+" WHERE server_id=$1 AND user_id=$2", server, user).Scan(&m); err != nil {
		t.Fatal(err)
	}
	return m
}

func ingestionCase(t *testing.T, pool *pgxpool.Pool, step string) {
	ctx := context.Background()
	ids, _ := snowflake.New(1)
	raw := rank.Raw(step)
	ps := players(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)
	req := newMatch(server1, ps, 2)
	key := "it-" + step

	var t1, t2 []int
	for i, p := range ps {
		m := mmrOf(t, pool, raw, server1, p)
		if i < 5 {
			t1 = append(t1, m)
		} else {
			t2 = append(t2, m)
		}
	}
	want1, want2, _ := elo.Apply(t1, t2, 2)
	sumBefore := sumMMR(t, pool, server1, raw)

	res, replay, err := match.Ingest(ctx, pool, ids, step, key, req)
	if err != nil || replay {
		t.Fatalf("%s first ingest: replay=%v err=%v", step, replay, err)
	}
	for i, p := range ps {
		want := want1
		j := i
		if i >= 5 {
			want, j = want2, i-5
		}
		if got := mmrOf(t, pool, raw, server1, p); got != want[j] || res.Players[i].MMRAfter != want[j] {
			t.Fatalf("%s player %d: table %d, response %d, want %d", step, p, got, res.Players[i].MMRAfter, want[j])
		}
	}
	if s := sumMMR(t, pool, server1, raw); s != sumBefore {
		t.Fatalf("%s: rating sum %d -> %d", step, sumBefore, s)
	}
	if res.SummaryMessage.Author.ID != fmt.Sprint(ps[5]) || res.SummaryMessage.Author.Rank < 1 {
		t.Fatalf("%s summary author: %+v", step, res.SummaryMessage.Author)
	}
	msgTable := "messages"
	if raw {
		msgTable = "messages_raw"
	}
	var n int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM "+msgTable+" WHERE id = "+res.SummaryMessage.ID).Scan(&n)
	if n != 1 {
		t.Fatalf("%s: summary message not committed", step)
	}

	// Retry with the same key and payload: original result, no second Elo.
	again, replay, err := match.Ingest(ctx, pool, ids, step, key, req)
	if err != nil || !replay || !reflect.DeepEqual(again, res) {
		t.Fatalf("%s replay: replay=%v err=%v equal=%v", step, replay, err, reflect.DeepEqual(again, res))
	}
	if got := mmrOf(t, pool, raw, server1, ps[0]); got != want1[0] {
		t.Fatalf("%s: replay changed MMR to %d", step, got)
	}

	// Same key, different match: conflict.
	if _, _, err := match.Ingest(ctx, pool, ids, step, key, newMatch(server1, ps, 1)); !errors.Is(err, match.ErrConflict) {
		t.Fatalf("%s conflicting payload: %v", step, err)
	}

	// A non-member and a player from another server: 404, nothing committed.
	bad := players(10, 11, 12, 13, 14, 15, 16, 17, 18, 19)
	bad[9] = nonMember
	before := mmrOf(t, pool, raw, server1, bad[0])
	if _, _, err := match.Ingest(ctx, pool, ids, step, key+"-bad", newMatch(server1, bad, 1)); !errors.Is(err, match.ErrNotFound) {
		t.Fatalf("%s non-member: %v", step, err)
	}
	if mmrOf(t, pool, raw, server1, bad[0]) != before {
		t.Fatalf("%s: failed match changed a rating", step)
	}
	var claimed int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM match_ingestions WHERE idempotency_key = $1", key+"-bad").Scan(&claimed)
	if claimed != 0 {
		t.Fatalf("%s: failed match left its key claimed", step)
	}
	// Ranks are still exact after the write.
	checkRanks(t, pool, step)
}

func TestMatchIngestion(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	ingestionCase(t, pool, "A0")  // raw tables, new connection semantics are the handler's job
	ingestionCase(t, pool, "A6")  // normalized
	ingestionCase(t, pool, "A10") // normalized, latest pre-bucket step
	applyMigration(t, pool, "A11")
	ingestionCase(t, pool, "A11") // buckets, server lock, guard trigger
}

// burst runs n matches in parallel over a pool of 20 players, so most matches
// share players with several others in flight. Any deadlock fails the test.
func burst(t *testing.T, pool *pgxpool.Pool, step string, n int) {
	ctx := context.Background()
	ids, _ := snowflake.New(2)
	raw := rank.Raw(step)
	sumBefore := sumMMR(t, pool, server1, raw)
	var matchesBefore int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM match_ingestions").Scan(&matchesBefore)

	var wg sync.WaitGroup
	errs := make(chan error, n)
	for i := range n {
		wg.Go(func() {
			r := rand.New(rand.NewPCG(uint64(i), 99))
			perm := r.Perm(20)[:10]
			req := newMatch(server1, players(perm...), 1+r.IntN(2))
			_, _, err := match.Ingest(ctx, pool, ids, step, fmt.Sprintf("burst-%s-%d", step, i), req)
			if err != nil {
				errs <- err
			}
		})
	}
	// Five concurrent retries of one key: exactly one match.
	dupReq := newMatch(server1, players(20, 21, 22, 23, 24, 25, 26, 27, 28, 29), 1)
	created := make(chan bool, 5)
	for range 5 {
		wg.Go(func() {
			_, replay, err := match.Ingest(ctx, pool, ids, step, "dup-"+step, dupReq)
			if err != nil {
				errs <- err
				return
			}
			created <- !replay
		})
	}
	wg.Wait()
	close(errs)
	close(created)
	for err := range errs {
		t.Errorf("%s burst: %v", step, err)
	}
	firsts := 0
	for c := range created {
		if c {
			firsts++
		}
	}
	if firsts != 1 {
		t.Fatalf("%s: %d first-time ingestions for one key, want 1", step, firsts)
	}
	var matchesAfter int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM match_ingestions").Scan(&matchesAfter)
	if matchesAfter-matchesBefore != n+1 {
		t.Fatalf("%s: %d new matches, want %d", step, matchesAfter-matchesBefore, n+1)
	}
	if s := sumMMR(t, pool, server1, raw); s != sumBefore {
		t.Fatalf("%s: rating sum %d -> %d", step, sumBefore, s)
	}
	var deadlocks int64
	_ = pool.QueryRow(ctx, "SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()").Scan(&deadlocks)
	if deadlocks != 0 {
		t.Fatalf("%s: %d deadlocks", step, deadlocks)
	}
	checkRanks(t, pool, step)
}

// TestMatchBurst: 200 parallel matches sharing players (role 06 "Concurrency").
func TestMatchBurst(t *testing.T) {
	pool := newDB(t, preBucketMigrations...)
	burst(t, pool, "A0", 200)
	burst(t, pool, "A6", 200)
	applyMigration(t, pool, "A11")
	burst(t, pool, "A11", 200)

	// Bucket counts must still equal a full recount.
	var drift int
	err := pool.QueryRow(context.Background(), `
		SELECT count(*) FROM (
			SELECT server_id, mmr / 25 AS bucket, count(*) AS players FROM player_ratings GROUP BY 1, 2
		) r FULL JOIN (SELECT * FROM rating_buckets WHERE players > 0) b USING (server_id, bucket)
		WHERE r.players IS DISTINCT FROM b.players`).Scan(&drift)
	if err != nil || drift != 0 {
		t.Fatalf("rating_buckets drift: %d rows (%v)", drift, err)
	}
}
