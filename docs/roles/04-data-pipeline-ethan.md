---
owner: Ethan
status: Accepted
spec_version: 2
last_updated: 2026-12-14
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

- [ ] Mon 14 Dec: fetch raw data, write the manifest, normalize to staging CSVs
- [ ] Tue 15 Dec: Elo replay, synthetic expansion, messages, load both schemas unthrottled with Aidan, then `seeder bloat`
- [ ] Wed 16 Dec: fix seed issues; record real-data counts below
- [ ] Thu 17 Dec: Redis bootstrap command
- [ ] Fri 18 Dec: data chapter input for Jerico

## Real-data counts

To fill in during Phase 2: real games, players, teams, leagues, date range.

## Risks and open questions

- Player identity across seasons and name changes may be messy. Use stable IDs and log every merge.
- LPL and other leagues hosted outside Riot may have gaps in the downloaded data. Record the gaps rather than filling them with synthetic rows.
