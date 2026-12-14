---
owner: JC
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# 03 SQL architecture: JC

SQL architect

## Mission

Own every table, index and query plan, so each ablation step changes exactly one database variable and its EXPLAIN plan proves the effect.

## Reads first

[Schema and exact rank](../00-high-level-spec.md#schema-and-exact-rank), [Leaderboard data](../00-high-level-spec.md#leaderboard-data-real-league-of-legends-results), [Ablation ladder](../00-high-level-spec.md#ablation-ladder), [Execution modes](../00-high-level-spec.md#execution-modes), and [Benchmark methodology](../00-high-level-spec.md#benchmark-methodology) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| `db/0nf_slow.sql` | 2 | Denormalized tables load the full seed; no secondary indexes; `autovacuum_enabled = false` on every `*_raw` table ([ADR-0022](../adr/0022-seeded-bloat-for-mode-1.md)) |
| `db/migrations/ablation/A1b.sql` | 3 | `VACUUM FULL` on the `*_raw` tables and autovacuum back on; `down` restores the bloat snapshot |
| `db/3nf_fast.sql` | 2 | All 3NF tables, keys, foreign keys, partitions and Mode 2 indexes |
| `db/migrations/ablation/A2.sql` to `A11.sql` | 3 | Each file adds or drops only its step's objects and has a matching `<STEP>.down.sql`; files manage their own transactions (`loadtest/run-step.sh` runs them as-is) |
| `db/queries/` named query set | 3 | Every API query exists as a named, parameterized file (`<name>.sql`); these are also the `/explain` allowlist. A `<name>.args` file with one line of sample SQL literals for `$1, $2, ...` lets `loadtest/run-step.sh` save its EXPLAIN plan |
| Rank bucket trigger | 3 | Bucket counts match a full recount after a 10,000-match burst |
| EXPLAIN evidence | 4 | `EXPLAIN (ANALYZE, BUFFERS)` for every query at every step saved in `results/` |

## Interfaces

- **Needs:** seed volumes and the `is_synthetic` rule from Ethan; query needs from James Russel and Daniel.
- **Provides:** schemas, migrations, named queries, `postgresql.conf` values (with Aidan), plan analysis for the report (with Jerico).

## Low-level design

### Column types

- IDs: `BIGINT` Snowflakes. Names: `TEXT` with `CHECK (length(...) <= 64)`. MMR: `INTEGER`. Times: `TIMESTAMPTZ`.
- `users`, `servers`, `matches` and `player_ratings` carry `is_synthetic BOOLEAN NOT NULL DEFAULT false`.
- `matches` also carries `source` (`oracles_elixir`, `synthetic`) and `source_game_id` (unique when present).

### Partitioning

```sql
CREATE TABLE messages (
  channel_id  BIGINT NOT NULL,
  id          BIGINT NOT NULL,
  author_id   BIGINT NOT NULL,
  content     TEXT   NOT NULL,
  content_tsv TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  created_at  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (channel_id, id)
) PARTITION BY HASH (channel_id);
-- 16 partitions: messages_p00 ... messages_p15
```

The `simple` text configuration keeps champion and team names unstemmed.

### Indexes by mode

| Index | Step added | Serves |
| --- | --- | --- |
| `messages_raw (channel_name, created_at)` | A2 | Channel page on denormalized tables |
| `player_stats_raw (server_name, mmr)` | A2 | Rank on denormalized tables |
| `messages_raw USING gin (content gin_trgm_ops)` | A5 | Substring search |
| `messages` primary key `(channel_id, id)` | A6 | Channel page and keyset history |
| `player_ratings (server_id, mmr, user_id)` | A6 | Rank window pass and range count |
| `messages USING gin (content_tsv)` | A7 | Full-text search |
| `messages (server_id, id)` after denormalizing | A8b | Guild search |

### Rank buckets

`rating_buckets(server_id, bucket, players)`, with `bucket = mmr / 25`. An `AFTER INSERT OR UPDATE OF mmr OR DELETE` trigger on `player_ratings` moves the player between buckets. Using a trigger means no code path can skip the update. The trigger is created only by `A11.sql`.

### Maintenance settings

- `player_ratings`: `autovacuum_vacuum_scale_factor = 0.01`, `autovacuum_vacuum_cost_limit = 1000`.
- `messages` partitions: `autovacuum_vacuum_insert_scale_factor = 0.05`, so the visibility map stays current under insert load.
- GIN on `content_tsv`: `fastupdate = on`, `gin_pending_list_limit = 1MB`. Measure write spikes under Chat Flood.

## Tasks by phase

- [ ] Mon 14 Dec: `0nf_slow.sql` and `3nf_fast.sql`, loaded empty and reviewed with Aidan
- [ ] Tue 15 Dec: load Ethan's seed, `VACUUM (ANALYZE)`, record sizes; named query set
- [ ] Wed 16 Dec: ablation migrations A2 to A11 with `down` files; bucket trigger; review James Russel's and Daniel's queries
- [ ] Thu 17 Dec: EXPLAIN evidence for every step; flag heap fetches on index-only scans
- [ ] Fri 18 Dec: EXPLAIN analysis for the report

## Risks and open questions

- At 4M rows, partitioning may show no gain. That is a valid result; report it, don't remove the step.
- The bucket trigger adds a write per rating change. Measure Match Burst with and without A11.
