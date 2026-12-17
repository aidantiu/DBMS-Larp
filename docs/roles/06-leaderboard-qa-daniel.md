---
owner: Daniel
status: Accepted
spec_version: 2
last_updated: 2026-12-17
---

# 06 Leaderboard API and QA: Daniel

Developer, QA engineer

## Mission

Build match ingestion and exact ranks in every mode, and prove through tests that every mode returns correct answers before anyone trusts its speed.

## Reads first

[Schema and exact rank](../00-high-level-spec.md#schema-and-exact-rank), [Leaderboard data](../00-high-level-spec.md#leaderboard-data-real-league-of-legends-results), [Execution modes](../00-high-level-spec.md#execution-modes), [Load targets](../00-high-level-spec.md#load-targets), and [Correctness and safety rules](../00-high-level-spec.md#correctness-and-safety-rules) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| Leaderboard endpoints | 3 | Correct in A0 to A11 against a reference rank computed in Go |
| `RankService` (SQL implementation) | 3 | James Russel's page assembly uses it; one query per page |
| Match ingestion | 3 | Match Burst at 200 matches/s: zero deadlocks, every retry handled once |
| Redis ranks, outbox, reconciler, checker | 5 | Mismatch counter stays at 0 through a full Mixed Traffic run |
| Test suite in CI | 3 | Unit, integration and equivalence tests run on every pull request |
| k6 scenario scripts | 3 | One script per preset with thresholds matching [Load targets](../00-high-level-spec.md#load-targets) |
| Gate report | 4 | Pass or fail per mode and step, with links to results |

## Interfaces

- **Needs:** schema, named queries and bucket trigger from JC; seeded data and Redis bootstrap from Ethan; k6 runner from Aidan.
- **Provides:** `RankService` to James Russel; leaderboard endpoints in `openapi.yaml`; scenario scripts to Aidan; the gate report to Joshua and Jerico.

## Low-level design

### Endpoints

| Method and path | Purpose |
| --- | --- |
| `POST /matches` | Ingest a result. Requires `Idempotency-Key`. Body: server ID, two teams of player IDs, winner. |
| `GET /servers/{serverId}/leaderboard?limit=100` | Top 100 with rank and MMR |
| `GET /servers/{serverId}/players/{userId}/rank` | One player's rank and MMR |

### Match transaction

Implemented in `api/match` with JC's named queries (`db/queries/`), one READ COMMITTED transaction:

1. `match_claim` the key in the shared `match_ingestions` ledger. If it is already claimed, `match_replay` it: the same payload returns the stored result with 200, a different payload returns 409 and applies nothing.
2. `rating_server_lock(server_id)` at every step before any rating row lock. It is a no-op until the physical schema is at A11, where it takes the per-server advisory lock (ADR-0029).
3. `rating_lock`: `SELECT … FOR UPDATE ORDER BY user_id` on the active representation (`player_stats_raw` in A0 to A5, `player_ratings` from A6). Fewer than ten rows means a nonmember: 404.
4. Elo through the shared `api/elo` package (start 1,500, K = 32, team averages; losers move by exactly minus the winners' delta, so the rating sum is preserved). Then `match_insert`, `match_player_insert` and `rating_update` in ascending user ID.
5. `message_insert` the `#match-results` summary, posted by the first listed winning player. Mode 3 adds an `outbox` row here.
6. `match_complete` stores the whole response, then commit. In Mode 3, apply `ZADD` to `rank:{server_id}` and delete the outbox row.

Live API matches are stored with `source = 'synthetic'` and `is_synthetic = true`, because they are not real pro games. Deadlocks and serialization failures return 503 and are logged, never retried silently.

### RankService

```go
type RankService interface {
    RanksFor(ctx context.Context, serverID int64, userIDs []int64) (map[int64]Rank, error)
    RankOf(ctx context.Context, serverID, userID int64) (r Rank, ok bool, err error)
    Top(ctx context.Context, serverID int64, limit int) ([]RankedPlayer, error)
}
```

`rank.New(q, step)` returns the Service for a step, reading through a pooled connection, A0's per-request connection or an open transaction. `RankOf` is the single-player range count from the spec. It serves `GET …/players/{userId}/rank` and the N+1 baseline.

| Implementation | Steps | Queries |
| --- | --- | --- |
| `sqlNPlusOne` | A0 to A3 | `player_rank` once per distinct author |
| `sqlWindow` | A4 to A10 | `page_ranks` once per page (raw tables until A5) |
| `sqlBuckets` | A11 | `page_ranks` and `player_rank` bucket variants |
| `redisZSet` | A12, A13 | Not built: returns 503 rather than silently falling back to SQL |

The SQL is a byte-for-byte copy of JC's files, including `user_name` and `server_exists` used by the handler; `TestQueriesMatchFiles` fails on drift. The database tests run against Postgres in CI.

### Test strategy

| Level | What | Tool |
| --- | --- | --- |
| Unit | Elo math, tie-break, Snowflake ordering | Go `testing` |
| Integration | Ingestion, replay, 409 and 404 in A0, A6, A10 and A11 against real Postgres | `api/itest`, Postgres service in the `api-tests` workflow |
| Equivalence | Leaderboard and ranks in every step A0 to A11 equal a Go reference rank, with ties and IDs above 2^53 | `api/itest` `TestRankEquivalence` |
| Concurrency | 200 parallel matches over 20 shared players plus 5 concurrent retries of one key: no deadlock, rating sum preserved, one match per key, buckets equal a recount | `api/itest` `TestMatchBurst` |
| Consistency | Redis rank equals SQL rank for 1,000 random players after a burst | Go test plus the runtime checker |
| Load | Each preset with thresholds | k6 |

### Gate report

Run from Aidan's laptop with the runner up. Gate runs hold 5 minutes and repeat 3 times; the ladder finds Mode 2's knee for the 70% fallback.

```sh
loadtest/run-step.sh mode1 --preset mixed-traffic --ladder 25,50,100,200,400 --duration 2m --repeats 1
loadtest/run-step.sh mode2 --preset mixed-traffic --ladder 1000 --duration 5m --repeats 3
loadtest/run-step.sh mode2 --preset mixed-traffic --ladder 600,800,1000,1200,1500 --duration 2m --repeats 1
loadtest/run-step.sh mode2 --preset match-burst --ladder 200 --duration 5m
node loadtest/gate-report.mjs results mode1 mode2 > results/gate-report.md
```

`gate-report.mjs` gives pass or fail per label, preset, hold and rate. Server p95 comes from `Server-Timing` (`server_total_ms` per rung), and runs marked `.invalid` are excluded. Before sign-off with Aidan and Joshua, check the verdicts against each run's Prometheus snapshot and confirm `pg_stat_database.deadlocks` stayed at 0 during Match Burst.

## Tasks by phase

- [x] Mon 14 Dec: test harness (`api/itest` against a Postgres service instead of `testcontainers-go`); shared Elo package `api/elo` for Ethan and the API
- [x] Tue 15 Dec: leaderboard endpoints; SQL `RankService` implementations
- [x] Wed 16 Dec: match ingestion; k6 scripts for all presets (`loadtest/k6/`); equivalence and concurrency tests in CI (`api-tests` workflow)
- [ ] Thu 17 Dec: gate report with Aidan (generator `loadtest/gate-report.mjs` ready; needs the Host A runs); Redis ranks, outbox, reconciler, checker (Mode 3, pending Joshua's keep-or-cut call)
- [ ] Fri 18 Dec: consistency checks; fixes until the 12:00 freeze

## Risks and open questions

- `K6_DATA` servers need `match_results_channel` set on every server that has a `#match-results` channel; the presets send matches only to those (#51).
- Ethan: a `K6_DATA` file of full-seed IDs in the shape of `loadtest/k6/data/fixture.json`; the k6 scripts default to the small fixture.
- James Russel: `rank.New(conn, step).RanksFor(ctx, serverID, authorIDs)` is ready for page assembly. The connection comes from `api/store`.

- Elo replay over real data (Ethan) and live ingestion must share one Elo function. Put it in a shared Go package.
- Bucket rows may become a lock hotspot under Match Burst. Compare A10 and A11 results before choosing Mode 2's final step.
