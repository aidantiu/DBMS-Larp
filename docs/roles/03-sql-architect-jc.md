---
owner: JC
status: Accepted
spec_version: 2
last_updated: 2026-12-15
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

Implementation and consumer contracts are in the [SQL handoff](../../db/README.md). [ADR-0029](../adr/0029-sql-delivery-and-reproducible-ablation.md) records proposed corrections; Aidan and affected owners have not approved this implementation yet. Bootstrap starts at A0; the separate final initializer reaches A11. Reference metadata and the transactional retry ledger are shared; measured raw reads do not join normalized workload tables.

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

This is the final shape. Benchmark bootstrap is unpartitioned without `content_tsv`; A7 adds the generated column and A8 creates these partitions. The `simple` text configuration keeps champion and team names unstemmed. A8b subsequently adds constrained `server_id`; its trigger derives it for COPY rows that omit it.

### Indexes by mode

| Index | Step added | Serves |
| --- | --- | --- |
| `messages_raw (channel_id, id)` | A2 (proposed ADR-0029) | ID-filtered channel page and later keyset history |
| `player_stats_raw (server_id, mmr, user_id)` | A2 (proposed ADR-0029) | ID-filtered exact rank/tie-break |
| `messages_raw USING gin (content gin_trgm_ops)` | A5 | Substring search |
| `messages` primary key `(channel_id, id)` | A6 | Channel page and keyset history |
| `player_ratings (server_id, mmr, user_id)` | A6 | Rank window pass and range count |
| `messages USING gin (content gin_trgm_ops)` | A6, replaced at A7 | Preserve indexed substring semantics during normalization |
| `messages USING gin (content_tsv)` | A7 | Full-text search |
| `messages (server_id, id)` after denormalizing | A8b | Guild search |

### Rank buckets

`rating_buckets(server_id, bucket, players)`, with PostgreSQL integer `bucket = mmr / 25`. A11 backfills counts and creates INSERT/UPDATE/DELETE triggers. Exact rank sums higher buckets and counts the lexicographically greater `(mmr,user_id)` tuples in the current bucket using bounded index predicates. Negative ratings and integer extremes remain exact.

At A11 every writer acquires `lock_rating_server(server_id)` before locking player rows in ascending ID order. A guard trigger rejects missing server locks and rating-key changes; the AFTER trigger updates bucket counts in the same transaction. This server-level serialization is part of A11's measured write cost, not a claim that bucket writes scale without contention.

### Query and rollback contracts

The [query manifest](../../db/queries/manifest.json) maps stable logical names to parameter types, result columns and applicable SQL variants. Xian resolves the same registry for the EXPLAIN allowlist; James/Daniel bind values through their driver. The harness uses reviewed `.args` samples and trusted fixture preparation, with every plan rolled back and every failure fatal.

Only A1b/A2/A5/A6/A7/A8/A8b/A11 have SQL migrations. Ordinary down files reverse objects while preserving data. A1b has no SQL inverse: its down file rejects direct use, and Aidan restores the whole-cluster baseline snapshot. A0/A1 never vacuum raw tables. Every migration transition is marked dirty before SQL and advanced only on success.

### Delivery status

- Implemented locally: schema entrypoints, staged migration pairs, 21 logical queries, query registry, deterministic fixture, exact buckets, SQL integration suite and harness corrections/tests.
- Local validation and fixture plans are in [results/local-jc](../../results/local-jc/README.md); these are not full-seed or benchmark evidence.
- Pending handoffs: Ethan's approved full seed and representative arguments; Aidan's design/harness review and cold-restore acceptance; James/Daniel/Xian's SQL-consumer reviews and API integration.
- Keep issues #13/#20 and the daily acceptance checkboxes open until their required seed, review and measured evidence exist.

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
