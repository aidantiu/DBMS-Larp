---
owner: JC
status: Accepted
spec_version: 2
last_updated: 2026-12-18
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
| `db/queries/` named query set | 3 | The manifest resolves each logical query/step to a parameterized `<name>__<variant>.sql` and matching `.args` sample; API consumers and `/explain` use the same allowlist |
| Rank bucket trigger | 3 | Bucket counts match a full recount after a 10,000-match burst |
| EXPLAIN evidence | 4 | `EXPLAIN (ANALYZE, BUFFERS)` for every query at every step saved in `results/` |

## Interfaces

- **Needs:** seed volumes and the `is_synthetic` rule from Ethan; query needs from James Russel and Daniel.
- **Provides:** schemas, migrations, named queries, `postgresql.conf` values (with Aidan), plan analysis for the report (with Jerico).

## Low-level design

### Column types

Implementation and consumer contracts are in the [SQL handoff](../../db/README.md). [ADR-0029](../adr/0029-sql-delivery-and-reproducible-ablation.md) (Accepted) records the corrections; ingestion, seed and messaging owners still review their parts. Bootstrap starts at A0; the separate final initializer reaches A11. Reference metadata and the transactional retry ledger are shared; measured raw reads do not join normalized workload tables.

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
| `messages_raw (channel_id, id)` | A2 (ADR-0029) | ID-filtered channel page and later keyset history |
| `player_stats_raw (server_id, mmr, user_id)` | A2 (ADR-0029) | ID-filtered exact rank/tie-break |
| `messages_raw USING gin (content gin_trgm_ops)` | A5 | Substring search |
| `messages` primary key `(channel_id, id)` | A6 | Channel page and keyset history |
| `player_ratings (server_id, mmr, user_id)` | A6 | Rank window pass and range count |
| `messages USING gin (content gin_trgm_ops)` | A6, replaced at A7 | Preserve indexed substring semantics during normalization |
| `messages USING gin (content_tsv)` | A7 | Full-text search |
| `messages (server_id, id)` after denormalizing | A8b | Guild search |

### Rank buckets

`rating_buckets(server_id, bucket, players)`, with PostgreSQL integer `bucket = mmr / 25`. A11 backfills counts and creates INSERT/UPDATE/DELETE triggers. Exact rank sums higher buckets and counts the lexicographically greater `(mmr,user_id)` tuples in the current bucket using bounded index predicates. Negative ratings and integer extremes remain exact.

Every writer calls `lock_rating_server(server_id)` before locking player rows in ascending ID order. The shared entrypoint is a no-op before physical A11; A11 replaces it with the advisory lock and a transaction-local guard marker. Earlier-mode requests on a physically A11 database therefore obey the guard too. The AFTER trigger updates bucket counts in the same transaction. This server-level serialization is part of A11's measured write cost, not a claim that bucket writes scale without contention.

### Query and rollback contracts

The [query manifest](../../db/queries/manifest.json) maps stable logical names to parameter types, result columns and applicable SQL variants. Xian resolves the same registry for the EXPLAIN allowlist; James/Daniel bind values through their driver. The harness uses reviewed `.args` samples and trusted fixture preparation, with every plan rolled back and every failure fatal.

Only A1b/A2/A5/A6/A7/A8/A8b/A11 have SQL migrations. Ordinary down files reverse objects while preserving data. A1b has no SQL inverse: its down file rejects direct use, and Aidan restores the whole-cluster baseline snapshot. A0/A1 never vacuum raw tables. Every migration transition is marked dirty before SQL and advanced only on success.

### Delivery status

- [PR #45](https://github.com/aidantiu/DBMS-Larp/pull/45) merged on 16 December with Aidan's approval and Accepted ADR-0029. It includes the schemas, migration pairs, 21 logical queries, buckets and harness corrections. Its final pinned PostgreSQL 17.12 CI passed 40 SQL checks including the 10,000-match burst.
- [Onboarding deep-history handoff](../../results/jc-deep-history/README.md) records matching 50-row OFFSET/keyset results after skipping 20,000 messages. Peer acceptance remains pending.
- [PR #47](https://github.com/aidantiu/DBMS-Larp/pull/47) and [PR #48](https://github.com/aidantiu/DBMS-Larp/pull/48) merged on 17 December. The registry on main now has 25 logical queries and 43 variants over 13 Must steps. Messaging uses the shared rank/connection services, advancing OFFSET pages and membership-checked COPY; the earlier consumer-review defects describe superseded PR heads.
- [PR #50](https://github.com/aidantiu/DBMS-Larp/pull/50) merged on 17 December with Aidan's approval. It supplies the EXPLAIN server-lock correction and database regressions, including manifest lock coverage and DSN handling. The [consumer review](../reviews/2026-12-16-jc-sql-integration.md) preserves the original findings and their resolution.
- [Local validation](../../results/local-jc/README.md) remains fixture evidence. Full-seed sizes/bloat/arguments, restore and A6/A8 timings, real cold-restore acceptance and benchmark plans remain pending Ethan/Aidan.
- [16 December validation](../../results/jc-validation-2026-12-16/README.md) records the updated 40-check SQL run, EXPLAIN endpoint regression and independent native tests of Daniel's integration.
- [18 December Docker validation](../../results/jc-docker-2026-12-18/README.md) records current main at `6d70270`: PostgreSQL 17.12 with verified local quotas, all 40 SQL checks/10,000-match burst, all 64 API tests and vet passed without skipped tests. It also publishes the original 17 December Docker result separately, preserving its tested commit.
- Issue #13 closed on 18 December after Aidan loaded/validated the synthetic fallback in #61. Issue #20 remains open for measured full-seed evidence. The [full-seed handoff](../reviews/2026-12-18-full-seed-evidence-handoff.md) records the available seed, cursor correction, plan auditor and exact artifact request; actual Host A results have not been independently analyzed here.

### Local full-size completion, 19 December

[Local evidence](../../results/jc-full-seed-local-2026-12-19/README.md) and the
[SQL chapter](../report/sql-analysis.md) now record all 13 Must steps, 296 plans,
51 cross-step page/rank comparisons, complete message-corpus hash equality,
full bucket recount and exact post-rollback counts. A6 took 198.799 s, A8 280.348 s
and A8b 717.097 s; maintenance is separate. Channel-page pruning executes one
partition, while guild search executes all 16. Heap Fetches include actual zero
and one counters; missing fields are not reported as zero.

The disposable clone was removed; the original independent A0 candidate remains.
These are warm local engineering observations, not deployed benchmark results.
During publication Aidan supplied Host A exports in
[PR #84](https://github.com/aidantiu/DBMS-Larp/pull/84). JC's
[measured analysis and audit in PR #86](https://github.com/aidantiu/DBMS-Larp/pull/86)
review all 318 saved plans, heap fetches, pruning, bucket-write and workload
observations. The audit flags dirty early captures and mixed commits; official
histogram signoff, migration/restore/space logs and deployed cursor equivalence
remain operator acceptance. Ethan is not a prerequisite for the completed local
work or the published measured chapter.

### Maintenance configuration

- `player_ratings`: `autovacuum_vacuum_scale_factor = 0.01`, `autovacuum_vacuum_cost_limit = 1000`.
- `messages` partitions: `autovacuum_vacuum_insert_scale_factor = 0.05`, so the visibility map stays current under insert load.
- GIN on `content_tsv`: `fastupdate = on`, `gin_pending_list_limit = 1MB`. Measure write spikes under Chat Flood.

## Tasks by phase

- [x] Mon 14 Dec milestone, accepted 16 Dec: both schema entrypoints load empty and Aidan reviewed/merged #45
- [x] Tue 15 Dec query handoff, merged 16 Dec: named messaging/rank queries, typed registry and sample arguments
- [x] Tue 15 Dec seed acceptance, recorded 18 Dec: Aidan loaded the full-size synthetic fallback, ran paired validation/bloat and closed #13 from #61's evidence; real-data import remains separate unfinished work in #14
- [x] Wed 16 Dec: SQL migration pairs through A11, bucket trigger and 10,000-match fixture correctness
- [x] Wed 16 Dec: review current messaging and leaderboard SQL integration; findings and remaining API-owner work recorded in the consumer review
- [x] Fri 18 Dec independent follow-up: synchronize merged integrations, validate against Docker, publish sanitized runtime/test evidence and reconcile the role/handoff/review status
- [ ] Thu 17 Dec: full-seed EXPLAIN evidence for every step, heap fetches and partition/bucket write-cost measurements with Aidan
- [x] Sat 19 Dec independent completion: full-size local plans through A11, heap-fetch/pruning/trigger evidence, migration costs, full-corpus and bucket verification; Host A acceptance remains separate
- [x] Fri 18 Dec report deliverable, completed 19 Dec: measured Host A SQL analysis for Jerico in PR #86, including provenance/acceptance gaps; owner signoff remains separate

### Remaining acceptance and dependencies

| Work | Original deadline | Prerequisite / consumer |
| --- | --- | --- |
| Fallback paired seed, sizes and baseline bloat | 15 Dec | Completed per Aidan's #61/#13 audit; entirely synthetic, real import still pending |
| Matched full-seed query arguments and valid write fixtures | Before full comparisons | Existing overrides available; Aidan regenerates the exclusive history cursor after the generator correction is reviewed |
| Physical baseline restore, A6/A8 timings, free-space checks and overnight estimate | Before full ablation | Seed/baseline now available; Aidan supplies actual timing/space logs |
| Full-seed plans, heap fetches, partitioning and A11 write-cost evidence | 17 Dec | Local run complete; Host A export reviewed in #86, with provenance and missing operational evidence recorded for #20 |
| Measured SQL analysis for Jerico | 18 Dec | Completed in #86; report integration and operator signoff remain |
| Deep-history peer acceptance | Pending reviewer | Exercise and row/plan evidence are complete |

Host A is off by default under amended ADR-0024. Coordinate its start/stop with Aidan for actual operations. Full-size local engineering evidence and the saved Host A analysis are complete; deployed seed selection and unresolved physical/provenance/gate acceptance still need Aidan's review and missing exports.

## Risks and open questions

- At 4M rows, partitioning may show no gain. That is a valid result; report it, don't remove the step.
- The bucket trigger adds a write per rating change. Measure Match Burst with and without A11.
