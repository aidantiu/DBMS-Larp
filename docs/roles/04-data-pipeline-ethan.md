---
owner: Ethan
status: Accepted
spec_version: 2
last_updated: 2026-12-19
---

# 04 Data pipeline: Ethan

Developer

## Mission

Turn real League of Legends pro results into a reproducible 5M-row data set, so the same command always gives the same database.

## Reads first

[Leaderboard data](../00-high-level-spec.md#leaderboard-data-real-league-of-legends-results), [Schema and exact rank](../00-high-level-spec.md#schema-and-exact-rank), and [Benchmark methodology](../00-high-level-spec.md#benchmark-methodology) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| Raw data snapshot `data/raw/` | 2 | Oracle's Elixir CSVs and Leaguepedia exports downloaded once, with SHA-256 checksums in `data/raw/MANIFEST.json` |
| Real-data report | 2 | Counts of real games, players, teams and leagues recorded in this file |
| `seeder` CLI | 2 | `seeder --seed 42 --target both` fills both schemas from raw files in a fresh database |
| Elo replay | 2 | Per-server ratings match a reference script on 1,000 sampled games |
| Synthetic expansion | 2 | Totals reach the seed volumes; every generated row has `is_synthetic = true` |
| `seeder bloat` | 2 | After loading: about 1M `messages_raw` updates, row-by-row `player_stats_raw` MMR replay, 10% deletes; `ANALYZE` only; at least 30% dead tuples in `messages_raw` ([ADR-0022](../adr/0022-seeded-bloat-for-mode-1.md)) |
| Redis bootstrap | 5 | `seeder redis-sync` rebuilds every server's rank set from `player_ratings` |

## Interfaces

- **Needs:** schemas from JC; the shared Elo package from Daniel.
- **Provides:** a seeded database for everyone; real-data counts for Jerico's report; the Redis bootstrap for Daniel.

## Low-level design

### Pipeline stages

1. **Fetch:** download Oracle's Elixir yearly CSVs and Leaguepedia tournament and roster tables into `data/raw/`. Never fetch during a seed run.
2. **Normalize:** map leagues to servers, teams to team records, players to users (keyed by Oracle's Elixir player ID, falling back to the Leaguepedia page name), and games to matches. Write staging CSVs.
3. **Replay Elo:** process games in date order within each server. Start at 1,500, K = 32. Each player's change uses the average Elo of both teams.
4. **Expand:** generate community servers, users, memberships and matches up to the seed volumes, sampling game length, win streaks and rating spread from the real data.
5. **Messages:** generate 4M messages, words drawn Zipf from a 50,000-word vocabulary seeded with champion and team names. Channel activity Zipf-skewed. Snowflake timestamps follow the match calendar.
6. **Load:** `pgx.CopyFrom` into both schemas, with indexes created after loading and then `VACUUM (ANALYZE)`.

### Determinism

- One `--seed` flag drives every random choice. The same seed and raw files give byte-identical staging CSVs.
- `seeder verify` prints row counts and a checksum per table for the benchmark log.

### Data rules

- Sources are Oracle's Elixir and Leaguepedia only. The Riot API is not used (ADR-0010).
- Credit lines for Oracle's Elixir (non-commercial use) and Leaguepedia (CC BY-SA) live in `data/ATTRIBUTION.md`.
- Leaguepedia is rate-limited: fetch once on Monday, cache in `data/raw/`, and never query it during a seed run.

## Tasks by phase

- [x] Mon 14 Dec deliverable, implemented by JC on 19 Dec: cache sources, write SHA-256 manifest and normalize a real-data candidate to paired staging CSVs
- [ ] Tue 15 Dec: Elo replay, synthetic expansion, messages, load both schemas unthrottled with Aidan, then `seeder bloat`
- [ ] Wed 16 Dec: fix seed issues; record real-data counts below
- [x] Thu 17 Dec deliverable, implemented by JC on 19 Dec: Redis bootstrap command with unit and PostgreSQL integration coverage; deployment/Mode 3 acceptance remains separate
- [x] Fri 18 Dec deliverable, drafted by JC on 19 Dec: [data chapter input for Jerico](../report/data-pipeline.md), awaiting report/owner review

## Real-data counts

JC's 19 December local candidate contains **8,619 real games, 2,837 players,
455 source teams and 49 leagues**, spanning **2024-01-05T14:08:39Z** to
**2024-12-08T09:03:13Z**. There are 4,425 player/league memberships and ratings.
It excludes 1,596 source games: 1,388 incomplete, 207 missing stable player IDs,
and one invalid team/winner case. The separate Elo reference agrees on every
accepted game, including a seeded 1,000-game sample. Repeating the real import
produced identical hashes for all eleven CSVs.

These counts describe the new local candidate, not Aidan's deployed entirely
synthetic fallback from [PR #61](https://github.com/aidantiu/DBMS-Larp/pull/61).
The [source manifest](../../data/raw/MANIFEST.json),
[attribution](../../data/ATTRIBUTION.md) and
[report chapter](../report/data-pipeline.md) preserve the distinction.

### Takeover implementation and acceptance

The [seeder README](../../seeder/README.md) documents the implemented commands:
`snapshot`, `import`, `verify`, `compose`, transactional `load --target both`,
and `redis-sync --quiescent`. `gen` retains Aidan's synthetic fallback;
`bloat.sql` remains the explicit bloat stage. The loader uses streaming PostgreSQL
CSV COPY into the approved schema, whose existing keys/indexes remain in place.
It does not implement the original proposed “indexes after loading” optimization.

Full-volume composition gives 100,000 users, 1,000 servers, 500,000 matches and
4 million generated messages before bloat; source matches account for 1.7238%.
The accepted schema has no team table or synthetic flag on every physical table;
dependent-row provenance is documented in the report. Empirical game-length,
streak and rating-spread calibration remains unimplemented. The pipeline must not
be marked fully accepted until this gap is implemented or explicitly scoped out.

Source/licensing approval, an independent review of JC's PR #55, and any Host A
deployment/new physical baseline remain owner actions. JC cannot independently
approve his own PR. At checked main `c6cdd43`, issue #57 was closed but its report
chapter and a recorded independent human approval of PR #55 were absent.
The implementation and report in this takeover are attributed to JC.

## Risks and open questions

- Player identity across seasons and name changes may be messy. Use stable IDs and log every merge.
- LPL and other leagues hosted outside Riot may have gaps in the downloaded data. Record the gaps rather than filling them with synthetic rows.
