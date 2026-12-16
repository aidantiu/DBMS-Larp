---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-16
---

# JC onboarding handoff: history after skipping 20,000 messages

**Query:** The assigned deep-history exercise from [onboarding](../../docs/onboarding/05-first-exercise.md), using the repository's deterministic synthetic fixture because the shared workshop script is absent. This is development evidence; peer acceptance is pending.

**Runtime:** PostgreSQL 17.11 on x86_64-windows, compiled by msvc-19.44.35229, 64-bit. Session work_mem=4MB, random_page_cost=1.1, shared_buffers=128MB. This exercise records query plans and output equivalence. Container quota verification and full-seed/Host A benchmarking use their separate acceptance procedures.

## Exact commands

Load an empty disposable database with [bootstrap](../../db/bootstrap.sql) and the [small fixture](../../db/fixtures/small.sql). The fixture has 25,100 messages in the selected channel. Set the session values, then run the same OFFSET query before and after adding only its message index:

```sql
SET random_page_cost=1.1; SET work_mem='4MB';
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT id, author_id FROM messages_raw WHERE channel_id = 1789000000000000030 ORDER BY id DESC LIMIT 50 OFFSET 20000;

CREATE INDEX jc_history_page_idx ON messages_raw (channel_id, id);
ANALYZE messages_raw;
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT id, author_id FROM messages_raw WHERE channel_id = 1789000000000000030 ORDER BY id DESC LIMIT 50 OFFSET 20000;
```

The follow-up cursor is the row immediately before the OFFSET window, selected at OFFSET 19,999. It is 1789234567890095101; the cursor is exclusive:

```sql
EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
SELECT id, author_id FROM messages_raw WHERE channel_id = 1789000000000000030 AND id < 1789234567890095101 ORDER BY id DESC LIMIT 50;
```

## Before and after evidence

| Case | Plan nodes | Scan output rows | Shared hits / reads | Execution ms |
| --- | --- | --- | --- | --- |
| Before index, OFFSET | Limit → Sort → Seq Scan | 25100 | 418 / 0 | 14.565 |
| After index, OFFSET | Limit → Index Scan | 20050 | 412 / 79 | 7.984 |
| After index, keyset | Limit → Index Scan | 50 | 4 / 0 | 0.133 |

Scan output rows means the scan node's Actual Rows, not total disk rows visited. Before-index filtering additionally removed 100 rows. Buffers are top-plan hit/read counts; cached blocks are still work. These sequential runs have different cache states, so timings are diagnostics rather than a controlled speedup claim.

**Output check:** All three queries return the same 50 IDs and author IDs in exactly the same order. IDs are stored as decimal strings in [rows.json](rows.json). Every keyset ID is below the cursor. Boundary IDs: first 1789234567890095100, last 1789234567890095051.

**Finding:** Adding the index removed the scan/sort path, but OFFSET still consumed 20050 scan rows to return 50. The matched keyset query consumed 50 scan rows.

**Next test:** Repeat on Ethan's approved full seed at matched history depths, following Aidan's reset/warm-up procedure, and compare buffers and row counts before making performance claims.

## Reproduce and review

Run node db/tools/history-exercise.mjs with PSQL pointing to PostgreSQL 17's client and PGHOST, PGPORT and PGUSER set for a local disposable server. It creates/drops only its own jc_history_PID database and regenerates this directory. For the existing isolated native cluster, use port 55432 and user jc_test. Credentials come from the process environment and are not written here.

Evidence: [before plan](before-offset.json), [indexed OFFSET plan](after-index-offset.json), [keyset plan](after-keyset.json), [runtime and checks](validation.json).

Reviewer checklist: confirm the 50 ordered ID pairs match, inspect scan rows and buffers, verify the exclusive cursor, and approve or correct the finding. No peer approval is recorded yet.
