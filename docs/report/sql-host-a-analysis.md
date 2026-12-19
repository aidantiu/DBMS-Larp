---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# SQL analysis of Host A exports

Aidan's [PR #84](https://github.com/aidantiu/DBMS-Larp/pull/84), evidence commit
`d06091d1cec9b9a43de224141e79314e44e3c8c4`, supplies the actual Host A plans and
workloads. This chapter analyzes that export without operating Host A or changing
the raw observations. The [audit](../../results/jc-host-a-review-2026-12-19/README.md)
contains all 318 plan summaries and a measured extraction. Its data is the fully
synthetic fallback from PR #61, separate from JC's local mixed/calibrated seeds.

## Evidence coverage and provenance

Fourteen ablation captures cover all 13 Must steps (two A0 captures). All expected
plan/argument files are present and parse, but the structural auditor does not
accept the combined run set: the mixed-traffic A0 capture and A1 were dirty, and
source commits differ between early captures (`891d7f5`) and A1b onward
(`d71f234`). A0 also has a clean smoke capture. A common physical-baseline checksum
is recorded throughout, but that does not establish an unchanged API build,
successful cold restore or clean query-output equivalence by itself.

These findings require a patch/build explanation or clean replacement captures
before accepting a controlled full-ladder comparison. The measurements remain
useful individually. The auditor is deliberately stricter than simply counting
plan files; A1 has all 22 plans but fails its clean-worktree provenance check.

## Plan observations

The following execution times are individual saved PostgreSQL plans in ms,
not API latency or repeated medians. The audit identifies each run and SQL file.
A0 uses its clean smoke capture; A1 is included with its dirty-state qualification.

| Step | Channel page | Deep history | Player rank | Guild search |
| --- | ---: | ---: | ---: | ---: |
| A0 | 295.603 | 406.259 | 43.467 | 544.114 |
| A1 (dirty) | 271.913 | 381.385 | 51.144 | 515.322 |
| A1b | 232.101 | 334.947 | 29.788 | 491.514 |
| A2 | 0.163 | 23.390 | 2.300 | 483.589 |
| A3 | 0.215 | 0.153 | 2.341 | 471.059 |
| A4 rerun | 0.225 | 0.195 | 2.331 | 520.749 |
| A5 | 0.215 | 0.148 | 2.361 | 115.033 |
| A6 | 1.185 | 1.106 | 1.333 | 178.093 |
| A7 | 1.179 | 1.312 | 0.191 | 503.264 |
| A8 | 1.097 | 0.944 | 0.199 | 94.401 |
| A8b | 1.064 | 1.009 | 0.182 | 46.972 |
| A10 | 1.125 | 0.966 | 0.178 | 14.730 |
| A11 | 1.281 | 1.067 | 0.291 | 57.016 |

A2 replaces large raw scans with indexed access. A3's saved exclusive-keyset
history plan is much shorter than A2's deep OFFSET plan, but this export predates
PR #77's cursor correction. It does not include a result-row comparison proving
the two cursors select the same page/sentinel. JC's separate local equivalence
proof cannot establish that property for this different deployed dataset.

A1b removes raw bloat before later indexing/normalization, so later improvements
must not all be attributed to normalization. A5 and A7 also change search access
and then semantics (substring to full text); the same search string does not
guarantee the same result set. A7 is slower than A6 in this captured search plan.
The non-monotonic observations are part of the result, not a reason to omit steps.

A6 player-rank index-only scans report zero Heap Fetches, while its leaderboard
reports 63; A7/A8b/A10/A11 leaderboards report 65 and A8 reports 63. A2 raw rank
reports 2,701. Missing Heap Fetches is unreported, not zero. Covering indexes do
not guarantee heap-free reads when visibility-map state changes under writes.

From A8 onward, channel pages/history include and execute `messages_p14` alone.
Guild searches include and execute all 16 message partitions, including after
A8b's `server_id` denormalization. Channel hashing does not prune a server-only
predicate. Buffers in the audit are root-inclusive; do not sum ancestor and child
buffers or multiply reported Heap Fetches by loops.

A11 player-rank execution is 0.291 ms versus A10's 0.178 ms in these samples.
The bucket step therefore cannot be described as a measured per-query speedup
here. Its rating update takes 4.763 ms versus A10's 0.284 ms, with one bucket
trigger call at 2.161 ms and one write-guard call at 2.233 ms. This is a rolled-back
single-row plan, not committed Match Burst cost or a concurrency/deadlock test.
The required server lock remains a possible write-contention cost.

## Workload result and gate qualification

The [operator summary](../../results/final/SUMMARY.md) records the early ladder's
overload and later improvements. It must not be read as a table of successful
offered throughput: whole-ladder averages mix passing and overloaded rungs.
A1/A4/A10 include API behavior that SQL plans alone cannot measure. A11 without
the later changes has a p95-based 200 RPS knee; p99 was not recorded for that
ablation, as the generated report explicitly notes.

The separate Mode 2 build `9e9829b` includes pool 16 and then-unmerged gzip PR #74
(now merged). Its recorded build identity remains the experiment's provenance.
At 300 offered RPS it serves 299.5 RPS with server p95 71.9 ms / p99 211.2 ms;
400 RPS fails at p95 4,920.3 ms / p99 6,306.4 ms. The recorded knee is 300 and
ADR-0030's 70% fallback is 210 RPS. These observations do not isolate gzip from
the pool-size change and do not show 1,000 RPS acceptance on current main.

At 210 RPS, three non-invalid runs pass and two fail. Excluding the separately
marked 47-drop run gives median server p95 43.6 ms, p99 85.7 ms, errors 0%,
with p95 spread 39.4–361.1 ms. This reproduces the report's median PASS arithmetic;
it is not five successful repetitions. The two failures served approximately
197.6 and 189.8 RPS and dropped 3,722 / 4,469 iterations. The current harness
checks generator validity only for threshold-passing runs; failed overload runs
remain visible. Preserve that convention rather than silently discarding failures.

The official SLO uses the API histogram. The export's Prometheus p95 series are
per route/time window, not the whole-run k6 quantile, and no API p99 snapshot is
included. Two files for run `3a99db` (`api_p95` and `api_rps`) are empty. Consequently
this review verifies the k6 arithmetic but does not independently sign off the
official histogram gate. Aidan must reconcile the missing monitoring and confirm
which build/restore/run set is accepted. Keep the two failures and spread in the
report even if the median criterion is accepted.

## Remaining operator acceptance

The export supplies plans and workload observations. It does not include the
requested measured A6/A8 migration timings, restore timing/free-space trial,
overnight feasibility log, full corpus/result equivalence or Match Burst evidence.
The local migration timings in JC's other bundle belong to a different machine
and dataset and cannot fill those fields. Aidan supplies missing operational
evidence or explicitly records the limitation; Jerico can use this measured
chapter now with these qualifications. Issue #20 remains open for acceptance.

The [presenter handoff](jc-sql-presenter-handoff.md) provides a short script and
Q&A. The [asynchronous review record](../reviews/2026-12-19-jc-report-review.md)
separates completed source checks from the pending assembled report/deck review.
