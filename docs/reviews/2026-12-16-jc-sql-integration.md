---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-18
---

# JC SQL integration review: 16 December

Reviewed main at `2266d8b` after [PR #45](https://github.com/aidantiu/DBMS-Larp/pull/45) merged, and Daniel's [PR #47](https://github.com/aidantiu/DBMS-Larp/pull/47) at `a5c147da132c75337d4322ecdb6448ce04c5b443`. This is a source and fixture review; full-seed acceptance remains dependent on [Ethan's #14](https://github.com/aidantiu/DBMS-Larp/issues/14).

**18 December update:** PRs #47, #48 and [#50](https://github.com/aidantiu/DBMS-Larp/pull/50) merged on 17 December. The sections below preserve findings against the stated historical heads; they are not current merge blockers. Main at `6d70270` resolves the OFFSET/COPY and A0 connection findings, and includes the EXPLAIN fix. The shared registry now has 25 logical queries, 43 variants and 13 Must steps.

## Daniel: ranks and match ingestion

- The PR registry contains 23 logical queries and 41 physical variants over 13 Must steps, including the requested summary-channel and username reads. Its `TestQueriesMatchFiles` checks the copied SQL against those files; both rank/match checks passed in CI.
- Rank selection preserves raw tables through A5, normalized windows/range counts through A10 and exact buckets at A11. Window ranking happens before author filtering; MMR descending and numeric user ID descending agree with the reference rank.
- Match ingestion claims the shared idempotency key first and replays it in a subsequent statement, giving READ COMMITTED a new snapshot after a competing claim commits. Changed payloads return the proposed 409; HTTP policy approval remains the endpoint owner's responsibility.
- Every mode calls the shared server-lock function before ordered player-row locks. Match/player rows, rating changes, the summary and the original result are committed together. Responses follow successful commit. The shared Elo implementation preserves the rating sum.
- Verified CI evidence: [API tests](https://github.com/aidantiu/DBMS-Larp/actions/runs/49744234976) ran `TestRankEquivalence`, `TestMatchIngestion` and `TestMatchBurst` successfully; those tests did not skip. The burst covers 200 parallel matches and concurrent retries. This supports fixture correctness, not a throughput claim.
- Independent local verification on native PostgreSQL 17.11: all three database integration tests ran and passed, along with the match/rank/Elo unit packages and their vet checks. No database integration tests skipped in that run.
- Nonblocking coverage follow-up: explicitly exercise an A6/A10 API request on a physically A11 database. The source now takes the lock for every mode; the pre-A11 request must keep that behavior in future refactors.

No additional blocking SQL transaction/rank defect was found in this reviewed head. Real workload cost, full-seed IDs and report measurements remain pending. This review does not approve unrelated frontend/security interfaces or claim those owners' sign-offs.

## James Russel: messaging integration

Main still has fixture handlers, but [PR #48](https://github.com/aidantiu/DBMS-Larp/pull/48) now supplies real messaging queries and micro-batched COPY. Reviewed its updated head `b12c2c6aa88169adc331dddd7b4cc8b8b4c82c81` against the merged SQL contracts. Its latest push also integrates Daniel's RankService and adds Mode 3 caching; this review covers the SQL boundary, not Redis correctness or that broader scope.

Two blocking SQL integration findings reproduce against the small fixture on native PostgreSQL 17.11:

| Finding | Reproduction and required correction |
| --- | --- |
| OFFSET pages repeat the latest page | With A0 and `limit=2`, requests for `page=1` and `page=2` both return IDs `1789234567890115100` and `1789234567890115099`. `ListMessages` selects `channel_page` whenever `before` is empty, while OFFSET modes reject any nonempty `before`; therefore `channel_history_offset` is unreachable. Select it using the page number and bind `(channel_id,page,limit)`. Cover distinct adjacent pages and the deep-history boundary with real database tests. |
| A10 COPY bypasses the insert membership predicate | Add existing user `1789000000000000999` without membership in channel `1789000000000000030`'s server. A6 POST returns 500 and persists zero rows; A10 POST returns 201 and persists one row. The named insert checks `server_members`; direct COPY only encounters the separate user/channel foreign keys. Validate membership before committing COPY and test that both paths reject the same invalid writer. Return the approved endpoint error instead of the current A6 internal error. |

The disposable reproduction loaded `db/bootstrap.sql`, `db/fixtures/small.sql`, and A6/A7/A8/A8b/A11 migrations, then mounted the real handler with identity/mode middleware and the published query directory. It used a dedicated database and was cleaned up afterward. These outcomes establish defects, not passing messaging acceptance.

The earlier head `3b1ca78` also called `page_ranks` before A4, where that name has no variant, silently returning zero ranks. **Resolved in the reviewed head:** A0 and A4 now agree on the first author's rank/MMR (`187/1425`) through RankService. Keep that regression covered.

One remaining source-level ablation concern: messaging always uses `pgxpool`, including A0, while A0's specified baseline creates a connection per request. Align messaging with the shared step-aware connection provider so the A1 measurement changes only connection management. Keep rank failures visible rather than silently replacing live ranks with zero.

The SQL handoff already supplies the necessary variants and columns. Preserve limit-plus-one trimming, exclusive keyset cursors from A3 and commit-before-acknowledge behavior. James owns these endpoint corrections and database equivalence tests; Ethan's full seed is not required to reproduce or fix them. No review comment or approval was posted to his PR by this run.

## Xian: EXPLAIN integration finding

The published executor starts a rolled-back transaction and sets timeouts, but executes rating queries without the shared server lock. On a physically A11 database, the rating-update trigger therefore rejects the write plan with SQLSTATE 55000; selecting an earlier query variant does not remove the physical guard. Rating row-lock plans should follow the same server-before-player protocol.

The failure was reproduced against the actual A11 migration (SQLSTATE 55000). This branch fixes the boundary by passing only the registry-validated server argument to the shared lock inside the same rolled-back transaction. Operator fixture `setup` SQL remains outside the browser contract.

The endpoint suite passed against native PostgreSQL 17.11, including the existing timeout/rollback test and a regression using the real schema/migrations, two server IDs above JavaScript's safe integer range, and A6/A10/A11 requests on physical A11. Ratings and buckets remained unchanged after the write plans. The updated SQL suite also passed all 40 checks and the 10,000-match burst. Pinned PostgreSQL 17.12/race coverage is configured in this branch's database CI; its result is separate from these native runs.

The prior API CI run skipped the separate `TestPostgres` because only `TEST_DATABASE_URL` was set. This branch makes both supported test URL variables usable, isolates the tests in their own schemas, and adds EXPLAIN database coverage to the pinned PostgreSQL workflow.

## Resolution on merged main

- `historyQuery` selects `channel_history_offset` for OFFSET pages after page 1. `TestMessagingOffsetPagesAdvance` checks successive pages, the last full page and history exhaustion.
- COPY validates each `(channel_id,author_id)` through `message_batch_members` inside its transaction. `TestMessagingWritersAreRejectedAlike` covers valid and invalid writers in A0/A6/A10; mixed-batch tests ensure an invalid row does not fail valid neighbours. A successful response follows commit.
- Messaging borrows connections through the shared step-aware provider. A0 opens a fresh connection; A1 onward uses the pool. Rank failures are returned instead of silently producing rank zero; `TestMessagingRankFailuresAreNotRankZero` covers that boundary.
- EXPLAIN uses the bound server lock and always rolls back. PR #50 also added manifest-driven lock-set coverage, keyword/value DSN support and regression coverage for lock timeout.

These are source and regression-coverage resolutions. They do not establish full-seed performance or Redis/Host A acceptance.

The [18 December Docker run](../../results/jc-docker-2026-12-18/README.md) independently executed these merged regressions on PostgreSQL 17.12: all 64 API tests and vet passed, including messaging page advancement, writer rejection, mixed-batch isolation/shutdown, ranks, ingestion and EXPLAIN. No tests skipped. The separate SQL suite passed all 40 checks and its 10,000-match burst. This closes the fixture-level findings in this review; full-seed acceptance below remains pending.

## Remaining acceptance

| Item | Owner / prerequisite |
| --- | --- |
| Full-size synthetic fallback loaded; real import/provenance still pending | Aidan delivered #61; real-data work remains in #14 |
| Restore/A6/A8 timings and full overnight estimate | JC with Ethan's seed and Aidan's Host A access |
| Actual cold snapshot/restore acceptance and full-size build/space checks | Aidan with JC's scripts |
| Full-seed query plans, heap fetches, partition/write-cost conclusions | JC with Aidan/Daniel's runs |
| Full-seed messaging/leaderboard equivalence and workload costs | API owners with Ethan's seed; original fixture defects are resolved |

The seed was absent at the original review. Aidan subsequently loaded the full-size synthetic fallback in #61 and closed #13. The [full-seed evidence handoff](2026-12-18-full-seed-evidence-handoff.md) now tracks actual run artifacts and the remaining #20 analysis. Synthetic fallback results do not establish completion of the real-data import.
