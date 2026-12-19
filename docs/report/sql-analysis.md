---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# SQL analysis: local full-size evidence

The [complete evidence bundle](../../results/jc-full-seed-local-2026-12-19/README.md)
contains 296 ANALYZE/BUFFERS plans across all 13 Must steps, 51 cross-step page/rank
comparisons, five initial baselines, a complete bucket recount and canonical CSV
hash equality for every message before/after migration. All 51 deep-history rows,
including the sentinel after skipping 20,000 messages, match.

The data is the independent candidate from PR #79: 500,000 matches, 5,000,000
participants, 804,696 ratings and 3,599,385 post-bloat messages. It includes 8,619
real games. It is distinct from Host A's deployed synthetic fallback and from
the later calibrated generator. The run chains forward on a local clone; caches
carry across steps and some administrative/build activity ran concurrently.
It is engineering evidence, not a controlled repeated benchmark or a load gate.

## Observations supported by the plans

- A1b removes raw bloat before indexing/normalization. Its cleanup cost and
  physical-size changes must be separated from later schema/index effects.
- A2 enables indexed access on raw tables. A3 changes the deep-history predicate;
  the captured exclusive cursor and OFFSET page select identical rows.
- A6 builds the normalized workload indexes. Its full-size DDL took 198.799 s.
  Index-only scan Heap Fetches are captured per node. Player rank reports 1 at
  7 of its 10 index-only steps (A3, A4, A5, A7, A8, A8b, A10) and 0 at A2, A6 and
  A11; A11's leaderboard reports 1, every other captured scan 0. An absent
  counter is unreported, not zero. These maintenance-prepared visibility maps
  do not establish heap-fetch behavior under sustained writes.
- Guild search gets slower before it gets faster: 3016 ms at A0, 5529 ms at A5,
  10684 ms at A6 and 8968 ms at A7, then 1494 ms at A8 and 2.4 ms at A11. These are
  single warm samples on a chained clone, so the size of the A5–A7 rise is noisy,
  but the direction is a real negative result and stays in the analysis.
- A8's 16-partition rebuild took 280.348 s. The channel-page plan includes and
  executes one partition. A11 guild search includes and executes all 16: hashing
  by channel does not guarantee pruning for a server-only predicate.
- A8b's backfill took 717.097 s, with maintenance recorded separately. Schema
  improvements can impose substantial migration cost even when reads improve.
- A11's bucket recount matches all ratings. Rolled-back rating-update plans
  include guard/maintenance trigger calls and time. A single-row EXPLAIN cannot
  measure the server-lock bottleneck or Match Burst concurrency.
- A1/A4/A10 contain API-side changes. SQL plans alone cannot establish pooling,
  fewer network round trips or COPY batching gains. The large variation between
  successive samples also prevents attributing observed timings to one change.

## Remaining report input

Aidan's Host A exports still supply controlled repeats, physical cold restore,
the actual A6/A8 timing/space checks and workload/gate measurements. Those are
needed for the final performance conclusions in #20. The local DDL sum is about
1,805 seconds; replaying preceding DDL for every target would sum to about 8,954
seconds using these samples, before restore/maintenance/workloads. This is local
planning arithmetic, not an overnight Host A estimate.

Raw plans, captured arguments, SQL/registry hashes, relation sizes, sample timing
tables and full-corpus proofs are retained in the evidence bundle. The original
A0 candidate remains available; the disposable clone/tablespace were removed.

After this local run, Aidan published actual Host A exports in
[PR #84](https://github.com/aidantiu/DBMS-Larp/pull/84). JC's separate
[measured chapter and audit in PR #86](https://github.com/aidantiu/DBMS-Larp/pull/86)
analyze those 318 plans and workload records, including provenance and missing
operator evidence. They do not combine the two datasets into one experiment.
