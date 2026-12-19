---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# SQL handoff

Implementation for [#13](https://github.com/aidantiu/DBMS-Larp/issues/13) and [#20](https://github.com/aidantiu/DBMS-Larp/issues/20), delivered in merged PRs #45/#50. [ADR-0029](../docs/adr/0029-sql-delivery-and-reproducible-ablation.md) is Accepted; API integrations #47/#48 are also merged. #13 closed after Aidan loaded the synthetic-only fallback in #61. #20 can proceed with that dataset; the real import remains open in #14. Fixture checks are not a benchmark result.

[18 December Docker evidence](../results/jc-docker-2026-12-18/README.md) validates merged main, verified PostgreSQL 17.12 container limits, 40 SQL checks/10,000-match burst and all 64 API tests plus vet, with no tests skipped. It preserves the earlier Docker run under its original commit and records the resolved consumer findings.

## Dependency handoffs

[19 December local full-seed analysis](../docs/report/sql-analysis.md) now supplies
all 13 Must steps, 296 rollback-isolated plans, full message-corpus equality,
heap-fetch/pruning observations and measured A6/A8 costs. The [raw bundle](../results/jc-full-seed-local-2026-12-19/README.md)
identifies its independent local input cohort and limitations. Host A repeated
workload/restore acceptance remains with Aidan; these samples do not close #20.

| Owner | Available now | Still required |
| --- | --- | --- |
| Ethan / Aidan | A0 bootstrap, paired-seed checks; synthetic fallback and full-seed overrides loaded by Aidan in #61 | Real import/provenance still pending; regenerate matched history cursor before comparisons |
| James Russel | Merged messaging queries, shared ranks/connections and membership-checked COPY | Full-seed equivalence and workload evidence |
| Daniel | Merged exact ranks, shared Elo, ingestion and integration tests | Full-seed workload evidence and optional Redis ranks |
| Xian | Merged bound-parameter sandbox, allowlist and EXPLAIN server-lock fix | Any further security-owner follow-ups; full-seed plan arguments |
| Aidan | Accepted ADR, merged migrations, reset harness and snapshot helper | Cold-restore trial, full-size costs and benchmark runs |
| Joshua | Merged frontend and matching logical inspector names | Live gateway/API acceptance with its owners |
| Jerico | Local plan bundle and [analysis](../results/local-jc/analysis.md) | Full-seed/Host A results before performance claims |

## Entrypoints and loading

| Entrypoint | Empty-database result |
| --- | --- |
| `0nf_slow.sql` | Shared reference tables/ledger and unindexed raw workload tables, autovacuum disabled |
| `3nf_base.sql` | Shared references and normalized seed tables; no later-step workload indexes/FTS/partitions/buckets |
| `bootstrap.sql` | Both representations plus clean A0 state; use before Ethan's paired seed |
| `3nf_fast.sql` | Standalone final A11 normalized schema/state; use instead of bootstrap for a final-schema-only database |

These are psql scripts: use `-f` so `\ir` resolves relative to the file. Never concatenate them into a single SQL transaction: A1b cannot run inside one. Shared reference creation is reusable, but workload entrypoints intentionally fail on an already populated schema. There are no implicit drops or seed resets.

Docker Desktop must run Linux containers with at least 3 CPUs and 2 GB assigned. Preserve `infra/host-a/.env`, set its local data path to `./.pgdata`, and start only PostgreSQL:

```powershell
Set-Location infra/host-a
docker compose -f docker-compose.sut.yml up -d postgres
docker compose -f docker-compose.sut.yml ps
docker compose -f docker-compose.sut.yml cp ../../db postgres:/tmp/db
docker compose -f docker-compose.sut.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U dbms -d dbms -f /tmp/db/bootstrap.sql
docker compose -f docker-compose.sut.yml exec -T postgres psql -X -v ON_ERROR_STOP=1 -U dbms -d dbms -f /tmp/db/fixtures/small.sql
```

The fixture is optional and only for a fresh development database. It contains 200 users, two servers, 25,200 messages, tied ratings, IDs above 2^53 and history deeper than 20,000 rows. Message IDs encode their 1 January 2026 timestamps with the shared 2015 Snowflake epoch and message worker 1, so live API writes appear after the seeded history. The local history `.args` files use that fixture's exclusive cursor; older saved evidence and existing databases are not rewritten. Full seeding instead uses Ethan's approved deterministic CLI, unchanged by this package.

## Seed contract for Ethan

1. Load references once: users, servers, memberships, channels. Names are 1..64 characters; category may be null. IDs are positive BIGINTs supplied by the shared Snowflake generator.
2. COPY normalized ratings/messages/matches/players and the matching raw representation. Raw message fields include channel/server/author IDs and repeated names; raw ratings are one row per `(server_id,user_id)`. `matches_raw.raw.players` is a JSON array of player results. Inspect DDL for exact column order and always provide an explicit COPY column list.
3. Required synthetic flags are on users, servers, matches and ratings, including corresponding raw match/rating rows. Match source is `oracles_elixir` or `synthetic`; a non-null source-game ID is unique in normalized matches. Historical match idempotency keys must also be unique. Live ingestion uses the shared ledger; seed historical results there if they must be replayable through the API.
4. Vacuum/analyze normalized data. Generate physical bloat only in raw tables; mirror the final content/deletes/rating values into normalized data so both logical representations agree. Keep raw autovacuum off; ANALYZE only after bloat.
5. Run `validate-seed.sql` and the seeder's checksums/counts. Record live/dead tuple estimates and heap/index/total bytes. The small fixture does not meet the 30% baseline dead-tuple requirement.
6. Supply reviewed full-seed `.args` files with representative hot-channel/server IDs and valid write fixtures. The committed `.args` values refer to the small fixture. Aidan sets `QUERY_ARGS_DIR` to the approved override directory for real runs.

Indexes become active through migrations after loading. Do not run the final initializer before a baseline experiment. Never apply it over a database created by bootstrap.

## Query interface for James, Daniel and Xian

[`queries/manifest.json`](queries/manifest.json) contains logical names, ordered parameter names/Postgres types, result column names and explicit step-to-file mappings. Resolve aliases `1`/`mode1` to A0 and `2`/`mode2` to A11. A9 and optional Mode 3 are unavailable in this registry. Resolve the logical name plus explicit inspected step; return 404 for an unknown or unavailable name. Validate arity/types before binding with the PostgreSQL driver. Never interpolate browser values or accept arbitrary SQL. Snowflake JSON values are strings, converted to int64 after range checking.

| Query family | Consumer behavior |
| --- | --- |
| `channel_page`, `channel_oldest`, history variants | Return limit + 1 rows; trim the sentinel before assembling the existing response envelope. Messages include author metadata; obtain live ranks separately. |
| `channel_history_offset` | A0/A1/A1b/A2 only, one-based page; newest-first |
| `channel_history` | A3 onward, exclusive before-ID; newest-first |
| `server_search` | LIKE substring through A6; `simple` full-text from A7; newest-first |
| `player_rank` | Raw per-author window before normalization; normalized range count through A10; exact buckets at A11 |
| `page_ranks` | One server-wide window before filtering author IDs from A4; exact bucket counts at A11; returns rows ordered by user ID |
| `server_leaderboard` | Exact ranks ordered by MMR descending, then numeric user ID descending |
| Discovery/context | Shared reference metadata, mode independent; membership pages fetch a sentinel |
| Writes | Transaction statements and locks; API owns validation, Elo, envelopes and commit acknowledgment |

Before A4, James calls the single-player query once per distinct author. From A4, call `page_ranks` once. Preserve the live rank tie-break in every path. The registry's `columns` names are SQL rows, not new HTTP envelopes. Validate page/limit bounds in the API using its reviewed contract.

Xian's EXPLAIN endpoint loads only the reviewed SQL variant for the requested name/step. It uses bound parameters, a dedicated connection, `SET LOCAL statement_timeout='30s'`, JSON ANALYZE/BUFFERS and unconditional rollback. Registry `setup` is trusted fixture-only preparation for automated evidence, not arbitrary request SQL and not part of the public endpoint. The harness prepares setup with the same declared parameter types and executes it with the same `.args`, so full-seed overrides also select the correct lock server or claim key. For live A11 write EXPLAIN, acquire the server lock from the validated server parameter before locking/changing ratings. Files ending in `.args` are trusted operator-authored SQL literals, never browser input.

Joshua's draft `channel_page`, `player_rank`, `server_leaderboard` suggestions match these logical names. Suggested page params are `["1789000000000000030",50]` for the local fixture. Real seed IDs come from Ethan. The frontend does not apply migrations or treat synthetic fixture plans as benchmark evidence.

## Match transaction for Daniel

Use READ COMMITTED and one transaction for every statement below:

1. `match_claim(key, request_json)`. If it returns no row, perform a subsequent `match_replay(key)` read, compare original request JSON and return the stored result. Do not combine the claim and replay into one statement snapshot. Proposed changed-request behavior is 409, pending Daniel's approval; never apply Elo again for that key.
2. Validate ten distinct members/two teams and the summary channel. Call `rating_server_lock(server_id)` before any rating-row locks, at every step and in every request mode. Only one server may be changed per match transaction.
3. `rating_lock` returns players in ascending user ID. Verify all ten exist, compute Elo through Daniel's shared function, call `match_insert`, `match_player_insert` and `rating_update` for the active representation.
4. Insert the summary with `message_insert`; save the complete original API response via `match_complete`; commit before acknowledging. A deferred constraint rejects a claimed key without a result.
5. On any error roll back all effects. A10 micro-batching applies to standalone chat writes; the match summary stays inside the match transaction.

The ledger is shared across modes, while workload writes affect the selected representation. Benchmark resets restore both seed representations; this package does not introduce dual writes or claim that later writes automatically synchronize the two demo datasets. Cache invalidation, error mapping and HTTP wiring remain the endpoint owners' implementation.

At A11, rating inserts/deletes/updates require the server lock, even from maintenance code. `lock_rating_server` exists from A0 as a no-op and becomes the per-server advisory lock at A11, so the call depends on the physical schema, not the request's `X-DB-Mode`: an A6–A10 request against an A11 database still takes the lock its bucket guard needs. The lock is recorded in the transaction-local setting `dbms.rating_locks`, so the guard does not scan `pg_locks` per row. For a full seed into final A11, acquire server locks in ascending server order within each transaction. Bucket triggers reject key changes; replace a membership's rating via delete/insert under its lock. Zero-count buckets may remain; recount comparisons treat missing groups as zero.

## Migration and benchmark handoff for Aidan

Migrations exist only for A1b, A2, A5, A6, A7, A8, A8b and A11, each with a down file. A8/A8.down rebuild the message table under an exclusive lock; measure space/build time on the full seed. Reactions are cut, so no referencing message tables are introduced. Review incoming foreign keys before extending the schema.

After the approved full seed passes validation and bloat checks, initialize clean A0 state, commit/checkpoint, then capture the baseline from Aidan's laptop:

```sh
ssh "$HOST_A" "sudo -n bash -s -- capture baseline dbms-sut-postgres-1" < loadtest/pg-snapshot.sh
loadtest/run-step.sh A11 --dry-run
loadtest/run-step.sh A0 --preset smoke --ladder 10,20 --duration 30s
loadtest/run-ablation.sh --to A11
```

The host helper requires Aidan's noninteractive sudo access to preserve PostgreSQL file ownership. It accepts only `/data/pgdata`, uses owner-only `/data/dbms-snapshots`, checks image/checksum/free space, stops the app and PostgreSQL, and keeps `/data/pgdata.previous` only until the restored cluster passes `pg_isready` and the state check. The free-space check counts every copy an operation adds: a capture needs twice the cluster (archive plus a later extraction), a restore needs the archive's size. Leftover staging or previous copies from an interrupted restore are removed by the next operation. Peak usage during a run is the live cluster, the baseline archive, one prepared archive and one extraction: about 4× the cluster size. It never stops or rebuilds the VM. Snapshot archives contain database data and remain on Host A. A failed capture is incomplete and must be inspected before retrying. A failed migration leaves dirty state; restore the baseline rather than advancing its marker. A1b reversal is a whole-cluster restore, not direct execution of its rejecting down file.

Every measured invocation restores A0, migrates forward and prepares a cold target snapshot. It then runs every applicable EXPLAIN once as a preflight, so a broken query or `.args` file fails before the ladder. Every repeat restores that snapshot and performs its own warm-up. A0/A1 only ANALYZE raw data; later steps vacuum/analyze. Container stop/start clears shared buffers; it does not claim to clear the host OS page cache. EXPLAIN JSON/metadata lives under `results/<label>/explain/<run-id>/`. Plan failures stop evidence collection; invalid generator runs retain exit code 2. Missing Prometheus credentials are explicitly reported as skipped, not a measured server-side gate.

### Full-seed timing (seed available; measurements pending)

Each step replays all earlier migrations from A0, so A6 (GIN trigram), A7 (full-text) and A8 (16-partition rebuild) repeat for every later step. Aidan has loaded the full-size synthetic fallback and captured its A0 baseline. Record actual timing/space evidence here when exported:

| Measurement | Time |
| --- | --- |
| One baseline restore (stop, extract, checksum, start) | pending |
| A6 migration on the full seed | pending |
| A8 migration on the full seed | pending |
| Full `run-ablation.sh --to A11` estimate | pending |

The [full-seed evidence handoff](../docs/reviews/2026-12-18-full-seed-evidence-handoff.md) lists the artifacts JC needs and the read-only plan auditor. It also documents the corrected exclusive cursor and `EXPLAIN_TIMEOUT_MS`: the operator harness defaults to 30,000 ms, accepts 1,000..600,000 ms and records the selected budget. The browser `/explain` limit remains 30 seconds. Do not overwrite old run arguments after regeneration.

If the estimate does not fit one night, Aidan switches `run-ablation.sh` to chain forward: each step starts from the previous step's prepared snapshot and applies one migration.

For the later live Mode 1/2 comparison, Aidan restores the paired A0 snapshot and applies only normalized migrations A6, A7, A8, A8b and A11, using the same dirty-before/clean-after state protocol. Skip A1b/A2/A5 in this separate demo preparation so raw tables retain their original bloat, disabled autovacuum and no indexes. A cumulative benchmark A11 database has cleaned/indexed raw tables and must not be presented as the live A0 baseline. The benchmark harness always restores its own A0 snapshot before measuring, so demo preparation is not a benchmark run. Historical step inspection still requires Aidan to prepare the corresponding physical step; selecting a query variant in the browser does not recreate historical index or cache state.

## Validation

### Local full-size collector

`db/tools/local-full-seed.mjs` requires localhost, an explicitly named
`PGDATABASE=jc_sql_full_<digits>` disposable clone, clean A0 state and a fresh
`LOCAL_SQL_EVIDENCE_DIR`. It generates representative trusted arguments, applies
the forward ladder, preserves every plan/summary and rolls back every query write.
It does not create/drop databases, run SSH, restore cold snapshots or perform
workload gates. Provision the clone/tablespace separately and retain the original.

The exact counts, canonical message-corpus hashes and 51-row deep-history comparison
in `run.json` were added by a supplemental read-only collector before the clone was
removed; its executed bytes are kept in
`results/jc-full-seed-local-2026-12-19/supplemental-collector.txt`.

### Fixture and harness regression

Use Node 22+ and PostgreSQL 17 client tools against a disposable local server. The suite creates and drops only `jc_sql_test_<pid>` databases, leaving existing databases alone:

```powershell
$env:PSQL='C:/Program Files/PostgreSQL/17/bin/psql.exe'
$env:PGHOST='127.0.0.1'
$env:PGPORT='55432'
$env:PGUSER='jc_test'
node db/tools/registry.mjs
node db/tools/test.mjs
```

Set `SQL_EVIDENCE_DIR=results/local-jc` only when deliberately refreshing the committed fixture evidence. The suite runs every query/step, reverses migrations, checks exact ranks including integer extremes, and runs 10,000 transactional ten-player matches across two concurrent clients. `SQL_BURST_MATCHES` may reduce an iteration while debugging; acceptance uses 10,000.

On Linux, `bash`, `jq` and Node also run `node loadtest/test-harness.mjs`. On Windows set `BASH_BIN` to Git Bash and `JQ_BIN_DIR` to a folder containing `jq.exe`. The orchestration tests stub SSH/runner commands and never contact Host A. Real cold-cluster restoration still requires Aidan's operator acceptance.

The [database CI workflow](../.github/workflows/database.yml) uses pinned PostgreSQL 17.12. Local native 17.11 evidence must not be presented as that image's result. Full seed sizes, bloat reproducibility, full-size index build delays, container limits and the measured gate remain explicit acceptance items for Ethan/Aidan/Daniel.

The same workflow runs real-database tests for the EXPLAIN endpoint. Rating write/row-lock plans acquire the shared server lock from the validated server argument before executing ANALYZE, including earlier-mode requests on a physical A11 database. The endpoint rolls that lock and every write back together. See the [consumer review](../docs/reviews/2026-12-16-jc-sql-integration.md) for scope and the [deep-history handoff](../results/jc-deep-history/README.md) for JC's onboarding record.
