---
owner: JC
status: Accepted
spec_version: 2
last_updated: 2026-12-16
id: ADR-0029
title: "SQL interfaces and reproducible ablation state"
date: 2026-12-15
author: JC
approver: Aidan
spec_section: docs/00-high-level-spec.md#ablation-ladder
---

# ADR-0029: SQL interfaces and reproducible ablation state

## Planned

[JC's role](../roles/03-sql-architect-jc.md) supplies both schemas, named SQL and reversible steps. [ADR-0022](0022-seeded-bloat-for-mode-1.md) requires a repeatable bloated baseline, but proposes a logical dump. The original harness vacuums every table before every step and silently drops failed plans. The role's final-schema example includes partitioning/FTS that must first become active at A8/A7.

## Actual

Accepted by Aidan on 2026-12-16 after the review fixes in #45 (A11 lock at every step, snapshot disk accounting, EXPLAIN preflight). Full-seed timings stay pending #14 in the SQL handoff. Owner reviews still requested: Ethan (paired seed), James Russel (messaging), Daniel (rank/ingestion), Xian (registry/EXPLAIN). ADR-0028 is reserved by Joshua's unmerged frontend PR; this record intentionally uses 0029.

## Why it drifted

- A logical dump preserves live data, not physical dead tuples. Baseline reversal needs a whole-cluster physical copy, including transaction status and WAL.
- Baseline vacuum removes the variable A1b is meant to measure.
- Name-based raw indexes do not match ID-based API filtering/cursors. Partitioning/FTS installed at A6 would confound later steps.
- Separate raw/normalized unique keys cannot enforce the draft contract's cross-mode retry identity.
- Ordered player locks alone do not order bucket locks across different players. A11 needs a shared server-lock protocol before player locks.

## Decision

Proposed implementation choices, subject to the reviews above:

1. Raw workload tables carry numeric IDs, repeated names and JSON, and start with no indexes. A2 adds `(channel_id,id)` and `(server_id,mmr,user_id)`. Reference metadata retains its integrity keys outside raw reads.
2. Bootstrap both representations at A0. The standalone fast initializer builds final A11 using the same migration files. A6 introduces normalized workload indexes and retains substring indexing; A7 replaces substring indexing with FTS; A8 converts messages to 16 partitions; A8b adds constrained server IDs.
3. The query manifest is the common logical-name/parameter/variant contract for API consumers and the harness. It covers Must steps through A11. Unsupported modes and unavailable query/step combinations must fail explicitly. Extend it before enabling optional Mode 3 runs.
4. A shared `match_ingestions` ledger claims keys and stores the original request/result in the match transaction. An incomplete result is rejected at commit. A losing claim performs a subsequent READ COMMITTED read to see the winner's committed result. Daniel must approve the proposed 409 for unequal request JSON; no approved HTTP policy is claimed here.
5. At A11, every rating writer calls `lock_rating_server(server_id)` before selecting player rows for update. Player rows are then locked in ascending ID order. Triggers reject missing server locks and identity changes and maintain exact bucket counts. This serializes rating writes within a server; measure that cost honestly.
6. Ethan applies logical edits/deletes to both message representations while applying repeated physical churn only to raw tables. Capture normalized vacuum statistics before raw bloat; afterward use ANALYZE only on raw tables. Validate identical surviving messages/ratings before capture.
7. Aidan captures an immutable cold A0 cluster under `/data/dbms-snapshots/baseline`. Every measured invocation restores it and migrates forward. Each repeat restores a prepared snapshot and warms independently. A1b's down SQL rejects direct use; snapshot restoration is its inverse. Snapshot operations stop PostgreSQL and the app container, verify the image/checksum, and preserve the previous cluster on restore.
8. Migration state is dirty before each SQL file and clean only after success. Plan capture selects applicable manifest variants, rolls back writes, fails on missing/invalid evidence and records run/commit/baseline metadata. A0/A1 do not vacuum raw tables.

## Consequences

- Schemas and SQL can be handed off without waiting for the full seeder or frontend merge. The small fixture is development data, never the approved benchmark seed.
- The harness requires Aidan's maintenance window and sufficient space for cold archives, a staged restore and the previous cluster. No VM stop, resize or rebuild is introduced.
- Physical snapshots are tied to the exact image, architecture and cluster configuration. Host A operations are not executed by JC's test suite.
- Optional reactions and Redis outbox code are excluded. Future schemas must review any foreign keys referencing `messages` before using the table-rebuild migrations.
- API wiring, real seed acceptance, security sign-off and measured gate results remain the respective owners' work.

## Evidence

- [SQL handoff and local validation](../../db/README.md)
- [Local fixture evidence](../../results/local-jc/README.md)
- [JC schema task #13](https://github.com/aidantiu/DBMS-Larp/issues/13) and [migration task #20](https://github.com/aidantiu/DBMS-Larp/issues/20)
- PostgreSQL 17: [physical cluster backups](https://www.postgresql.org/docs/17/backup-file.html), [SQL dumps](https://www.postgresql.org/docs/17/backup-dump.html), [VACUUM](https://www.postgresql.org/docs/17/sql-vacuum.html), [consistent lock ordering](https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-DEADLOCKS)
