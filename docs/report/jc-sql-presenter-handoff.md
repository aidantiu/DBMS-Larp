---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# JC's SQL presenter handoff

Prepared for asynchronous handover on **19 December 2026, Asia/Manila**.
Joshua assigns the covering presenter; Jerico integrates the SQL material into
the report/deck. The evidence review and speaker notes are prepared. Review of
the assembled report/deck remains pending receipt of that draft; this document
does not record final approval or a rehearsal.

## Two-minute script

My section covers the database design and the evidence behind the ablation.
Mode 1 starts with denormalized raw tables. Mode 2 adds the reviewed normalized
schema, workload indexes, partitioning and exact rank buckets through A11.
A1b separately removes seeded bloat, so its effects belong to that cleanup step.

The plans explain several distinct mechanisms. B-tree indexes support channel
and rating lookups. Keyset history uses the last message ID instead of skipping
an increasing number of rows. The corrected cursor was checked against OFFSET
on our local dataset; the older Host A export still needs its own equivalence
confirmation.

Partitioning helps route a channel query: the saved channel-page plan executes
one of 16 partitions. A guild search still executes all 16 because its predicate
does not identify one channel partition. Covering indexes also do not eliminate
all heap access: the A11 leaderboard reports 65 Heap Fetches. Exact rank buckets
preserve rating and user-ID ordering, but add trigger and locking work to writes.

For throughput, the separate measured Mode 2 build reached a 300-RPS knee.
The accepted fallback rule therefore selected a 210-RPS gate. Its five
non-invalid repetitions contain three passes and two failures. The median k6
server p95 is 43.6 milliseconds and p99 is 85.7 milliseconds; the p95 spread is
39.4 to 361.1 milliseconds. The generated median verdict is PASS, with those
failures and the remaining monitoring qualification reported alongside it.

These benchmark results use the synthetic Host A baseline. Our locally verified
real-data candidates are separate. The evidence supports specific plan findings;
dirty early captures, changing builds and missing operator records limit broader
causal and acceptance conclusions.

## Evidence to show

Use these references when preparing the SQL portion of the deck. Query times
are individual saved EXPLAIN executions; workload p95/p99 are separate metrics.

| Presenter point | Evidence | Qualification |
| --- | --- | --- |
| Channel predicates route to one partition; guild search visits 16 | [Host A SQL analysis](sql-host-a-analysis.md#plan-observations), [selected plans](../../results/jc-host-a-review-2026-12-19/measured-review.json) | One saved plan demonstrates its observed routing, not a universal partitioning speedup |
| Index-only reads can still fetch heap tuples | A6 leaderboard: 63; A11: 65, in the same [plan extraction](../../results/jc-host-a-review-2026-12-19/measured-review.json) | An absent Heap Fetches field is unreported, not zero |
| A11 carries a write cost | Rating update 4.763 ms, bucket trigger 2.161 ms, guard trigger 2.233 ms in [Host A analysis](sql-host-a-analysis.md#plan-observations) | Rolled-back single-row plan; concurrent Match Burst cost is not established |
| Measured knee 300 RPS; fallback gate 210 RPS | [Operator summary](../../results/final/SUMMARY.md#mode-2-knee-ladder-a11--pool-16--gzip-2-min-per-rung), [gate parameters](../../results/final/gate-params.txt) | Pool 16 and gzip changed together; neither gets isolated credit |
| Gate median and repeat spread | [Gate report](../../results/final/gate-report.md), [all six run records](../../results/final/mode2/) | Exclude the marked 47-drop run; retain both failing non-invalid runs |
| Full-size local correctness | [PR #85](https://github.com/aidantiu/DBMS-Larp/pull/85): 296 plans, 51 comparisons and full message/bucket checks | Different dataset/machine; not a Host A performance or restore result |
| Real-data candidate validation | [PR #83](https://github.com/aidantiu/DBMS-Larp/pull/83): 8,619 real / 491,381 generated matches; 500,000 independent Elo checks | New generated CSVs are separate from the synthetic benchmark export |

## Likely questions and short answers

**Why does the project normalize and later add `server_id` to messages?**
Normalization separates entity/workload data. A8b deliberately stores a derived
server ID for guild filtering, with constraints and a derivation trigger keeping
it consistent. The report should explain that tradeoff and its measured cost.

**What changed from OFFSET to keyset history?**
The keyset query seeks below an exclusive message-ID cursor. It avoids asking
PostgreSQL to skip an ever-deeper prefix. Correctness still requires matching
the same IDs, order and sentinel, not merely comparing execution times.

**Why are covering indexes not always heap-free?**
The visibility map determines whether PostgreSQL can establish tuple visibility
without checking the heap. Writes can change that state. Report the actual
Heap Fetches counter from the relevant scan.

**Why does guild search touch every partition?**
Messages are hash-partitioned by channel ID. A server can contain many channels;
a server predicate does not identify one channel hash partition.

**How are ranks and ties kept exact?**
Order by MMR descending, then numeric user ID descending. Buckets count players
in higher rating buckets and apply the exact tuple comparison in the current
bucket. Writers maintain the counts transactionally under the server lock.

**Did buckets improve every measured operation?**
The saved A11 rank plan is 0.291 ms versus A10's 0.178 ms. It is not an observed
per-query speedup in that sample. The bucket and guard triggers also add write
work; the chapter keeps that result visible.

**Did the team achieve 1,000 RPS?**
The exported mixed-traffic ladder did not meet that target. The measured build's
knee is 300 RPS, so ADR-0030's fallback selected 210 RPS. State the median result,
repeat failures/spread and official-monitoring limitation together.

**Are those results from the real imported data or Mode 3?**
This export measures the synthetic fallback and Mode 2. The later real-data
candidates have their own manifests/validation. Mode 3 requires separate accepted
implementation and run evidence; it is not established by these artifacts.

## Delivery handoff

The [written review record](../reviews/2026-12-19-jc-report-review.md) lists the
checks to apply to Jerico's actual report and deck. Use the source-linked
[measured chapter](sql-host-a-analysis.md) for the SQL explanation.

Suggested message for JC to send personally:

> I cannot attend today's reporting. My SQL speaker notes, Q&A and evidence review
> are in PR #86; local full-size validation is in #85. Please assign a covering
> presenter. Send me the assembled report/deck so I can review the SQL sections
> asynchronously. The benchmark is the synthetic Host A dataset; please retain
> the three-pass/two-fail gate spread and the documented evidence limitations.
> Joshua, please confirm any instructor requirement for my absence.

No message has been sent by this handoff. Instructor-specific attendance and
submission arrangements remain for Joshua and the instructor to confirm.
