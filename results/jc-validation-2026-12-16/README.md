---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-18
---

# JC validation: 16 December

Historical evidence for the exact commits below. PRs #47/#48/#50 merged on 17 December; the messaging findings at `b12c2c6` were corrected before merge. See the [updated consumer review](../../docs/reviews/2026-12-16-jc-sql-integration.md#resolution-on-merged-main) for the resolution. The original results and their source commits are preserved here.

The [18 December Docker validation](../jc-docker-2026-12-18/README.md) independently checks the merged integration and publishes the earlier 17 December container result with its original source commit.

[validation.json](validation.json) records fixture correctness against native PostgreSQL 17.11 and Go 1.27.5 on Windows. The SQL source is merged main at `2266d8b`; the EXPLAIN fix is on this follow-up branch. Full-seed and Host A acceptance remain pending.

- The updated SQL suite passed all 40 checks and a 10,000-match transactional burst, including bucket recount, preserved rating sum, committed summaries and zero observed deadlocks.
- The EXPLAIN endpoint suite passed with both real database tests enabled. Its new regression covers physical A11, earlier requested modes, two string-safe server IDs, bound server locking and write rollback. The earlier unguarded SQL was reproduced with SQLSTATE 55000.
- Daniel's PR #47 at `a5c147d` passed independent local integration, match/rank/Elo tests and vet checks. Rank equivalence, ingestion and the 200-match concurrency test ran without skips.
- James's PR #48 at `b12c2c6` has two reproduced SQL contract defects: OFFSET page 2 repeats page 1, and an existing nonmember's message is committed by A10 COPY while A6 refuses the insert. A0/A4 rank equivalence is restored in this updated head. See the consumer review for exact inputs and the remaining connection-management concern; messaging acceptance is pending corrections.
- The [deep-history exercise](../jc-deep-history/README.md) records the same 50 ordered rows before indexing, after indexing and with a matched exclusive cursor. It has its own plans and row evidence.

Commands: `node db/tools/test.mjs` with `SQL_EVIDENCE_DIR=.local/jc-validation-2026-12-16`; `go test -count=1 -v ./explain` and `go vet ./explain` from `api/`; and `go test -count=1 -v ./itest ./match ./rank ./elo` plus vet from the isolated PR #47 checkout. Use the documented local test database environment. Credentials are not saved in these artifacts.

The large generated SQL plan bundle stays in the ignored local directory. This summary contains correctness outcomes, not latency/throughput gate measurements. Pinned Linux PostgreSQL 17.12 and race-detector checks run separately in CI. See the [consumer review](../../docs/reviews/2026-12-16-jc-sql-integration.md) and [SQL handoff](../../db/README.md) for remaining owner work.
