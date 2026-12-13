---
owner: Daniel
status: Accepted
spec_version: 2
last_updated: 2026-12-14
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

1. Insert into `matches`; on an idempotency-key conflict, return the stored result.
2. `SELECT … FROM player_ratings WHERE server_id = $1 AND user_id = ANY($2) ORDER BY user_id FOR UPDATE`.
3. Compute Elo changes (start 1,500, K = 32, team averages), update ratings, insert `match_players`.
4. Insert the `#match-results` summary message and, in Mode 3, an `outbox` row.
5. Commit. In Mode 3, apply `ZADD` to `rank:{server_id}` and delete the outbox row.

### RankService

```go
type RankService interface {
    RanksFor(ctx context.Context, serverID int64, userIDs []int64) (map[int64]Rank, error)
    Top(ctx context.Context, serverID int64, limit int) ([]RankedPlayer, error)
}
```

Implementations: `sqlNPlusOne` (A0), `sqlWindow` (A4 to A10), `sqlBuckets` (A11), `redisZSet` (A12+, falls back to SQL while the server has pending outbox rows).

### Test strategy

| Level | What | Tool |
| --- | --- | --- |
| Unit | Elo math, tie-break, Snowflake ordering | Go `testing` |
| Integration | Every endpoint against real Postgres and Redis | `testcontainers-go` |
| Equivalence | Same page, leaderboard and ranks in every mode and step (search excluded) | Go test over all `X-DB-Mode` values |
| Concurrency | 200 parallel matches sharing players: no deadlock, ratings sum preserved | Go test with goroutines |
| Consistency | Redis rank equals SQL rank for 1,000 random players after a burst | Go test plus the runtime checker |
| Load | Each preset with thresholds | k6 |

## Tasks by phase

- [ ] Mon 14 Dec: test harness with `testcontainers-go`; shared Elo package for Ethan and the API
- [ ] Tue 15 Dec: leaderboard endpoints; SQL `RankService` implementations
- [ ] Wed 16 Dec: match ingestion; k6 scripts for all presets; equivalence and concurrency tests in CI
- [ ] Thu 17 Dec: gate report with Aidan; Redis ranks, outbox, reconciler, checker (Mode 3)
- [ ] Fri 18 Dec: consistency checks; fixes until the 12:00 freeze

## Risks and open questions

- Elo replay over real data (Ethan) and live ingestion must share one Elo function. Put it in a shared Go package.
- Bucket rows may become a lock hotspot under Match Burst. Compare A10 and A11 results before choosing Mode 2's final step.
