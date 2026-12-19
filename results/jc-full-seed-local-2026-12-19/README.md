---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Local full-seed SQL evidence

All **13 Must steps** completed: **296 rollback-isolated ANALYZE/BUFFERS plans**, **51 cross-step page/rank comparisons** (5 initial baselines), a full 804,696-row bucket recount, exact post-rollback counts and complete source/final message-corpus SHA-256 equality. Deep history also matches all **51 rows including the sentinel** after skipping 20,000 messages.

This is a local engineering run on the independent PR #79 candidate (8,619 real/491,381 synthetic games), not the later calibrated generator, Host A, a cold-restored repeat or a load-gate result. It chains forward on one disposable template clone, so caches and statistics carry across steps. Some small local build/test activity occurred concurrently. Do not interpret single samples as causal speedups or production latency. Container CPU/memory limits and `maintenance_work_mem` were not recorded, so the DDL timings are not comparable with Host A's limits. Data/temporary files use container-local storage and WAL remains on the Windows bind mount.

## Captured measurements

Execution columns are individual PostgreSQL EXPLAIN execution milliseconds. Migration and maintenance columns are client-observed seconds; API-only steps have no DDL.

| Step | DDL seconds | Maintenance seconds | Channel page ms | Player rank ms | Search ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| A0 | 0.000 | 9.792 | 3053.279 | 549.412 | 3016.346 |
| A1 | 0.000 | 9.309 | 3100.838 | 546.579 | 2760.216 |
| A1b | 163.243 | 61.394 | 2962.750 | 214.885 | 2714.371 |
| A2 | 24.476 | 7.643 | 3.853 | 5.437 | 2754.111 |
| A3 | 0.000 | 8.542 | 0.148 | 2.065 | 3215.784 |
| A4 | 0.000 | 8.579 | 0.115 | 1.652 | 2829.566 |
| A5 | 174.344 | 10.912 | 7.370 | 3.940 | 5529.206 |
| A6 | 198.799 | 12.342 | 19.818 | 3.726 | 10683.825 |
| A7 | 245.314 | 56.718 | 236.311 | 4.894 | 8967.988 |
| A8 | 280.348 | 73.474 | 28.881 | 61.448 | 1494.187 |
| A8b | 717.097 | 195.539 | 37.399 | 4.699 | 121.764 |
| A10 | 0.000 | 23.475 | 0.598 | 1.856 | 2.930 |
| A11 | 0.948 | 23.438 | 0.607 | 1.677 | 2.413 |

A6 index creation took **198.799 s**; A8's 16-partition rebuild took **280.348 s**. The measured template clone took 111.524 s; this is not a cold whole-cluster restore. The chain's DDL sum is 1804.569 s. Repeating each prior DDL for every later target would total approximately 8953.839 s using these local samples, excluding restores, maintenance and workloads. This arithmetic is not an overnight Host A estimate.

## Plan findings

- A1b physically removes seeded raw bloat before indexes/normalization. Its cost and gains must be attributed separately from normalization. Relation sizes and live/dead estimates are saved per step.
- A8 channel-page planning includes 1 partition(s), with 1 executed. Runtime Subplans Removed is recorded only where PostgreSQL reports it; an absent field is not a measured zero.
- A11 guild search includes 16 partition(s), with 16 executed. Hash partitioning by channel does not guarantee pruning for a server-only predicate.
- Index-only Heap Fetches are recorded per scan in run.json. Missing Heap Fetches means unreported, not zero. VACUUM before collection favors clean visibility maps; live-write behavior still needs workload evidence.
- A11 rating-update trigger evidence: [{"name":"ratings_bucket_counts","calls":1,"time_ms":9.785},{"name":"ratings_write_guard","calls":1,"time_ms":12.45}]. This single rolled-back row update does not measure Match Burst contention or the server-lock serialization cost under concurrency.
- A1/A4/A10 include API-side changes. SQL plans alone do not establish pooling, query-count or COPY batching gains.

## Artifacts and remaining acceptance

[run.json](run.json) contains every summary, setting, relation size, equivalence hash and corpus proof. [plans.zip](plans.zip) retains all raw step folders, trusted arguments, captured registry variants, input metadata and the exact SQL bytes used, including their original line endings. Its SHA-256 is in run.json; byte hashes refer to these archived bytes because standalone Git text may normalize line endings. This is the local collector format, separate from Host A's run-step bundle format. [input-dataset.json](input-dataset.json) pins pre-bloat CSV/source provenance; [input-validation.json](input-validation.json) records the original post-bloat candidate. Source data stays cached outside Git. [supplemental-collector.txt](supplemental-collector.txt) preserves the exact supplemental verification code used; its hash is recorded. The reusable guarded finalizer is in db/tools.

The original candidate is retained. Host A physical restore/free-space trials, controlled repeated plans, A6/A8 timings, workload gates and the final measured SQL chapter still require Aidan's operator exports for #20. No Host A access or deployment occurred.

## Reported heap fetches

These are PostgreSQL's reported index-only scan counters, preserved per node without multiplying or summing inclusive plan metrics.

| Step | Query | Index-only relation: Heap Fetches |
| --- | --- | --- |
| A0 | player_rank | No index-only scan; Heap Fetches unreported |
| A0 | server_leaderboard | No index-only scan; Heap Fetches unreported |
| A2 | player_rank | player_stats_raw: 0 |
| A2 | server_leaderboard | No index-only scan; Heap Fetches unreported |
| A6 | player_rank | player_ratings: 0 |
| A6 | page_ranks | player_ratings: 0 |
| A6 | server_leaderboard | player_ratings: 0 |
| A8 | player_rank | player_ratings: 1 |
| A8 | page_ranks | player_ratings: 0 |
| A8 | server_leaderboard | player_ratings: 0 |
| A11 | player_rank | player_ratings: 0 |
| A11 | page_ranks | player_ratings: 0 |
| A11 | server_leaderboard | player_ratings: 1 |

The table samples five steps. Across all ten index-only steps, player_rank reports 1 at A3, A4, A5, A7, A8, A8b and A10, and 0 only at A2, A6 and A11 (see run.json).

The disposable clone and its container-local tablespace were removed after count, bucket, corpus and deep-history verification. The original A0 candidate remains available.
