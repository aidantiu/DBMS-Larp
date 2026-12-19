---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# JC's asynchronous SQL report review

Review date: **19 December 2026, Asia/Manila**. The team daily plan assigns JC
the final [report review](../roles/01-project-lead-joshua.md#team-daily-plan).
This record covers the available source material and prepares review of the
assembled delivery. It does not grant independent approval of JC-authored code.

## Scope and completion

- [x] Review the committed benchmark summary, ablation report and gate report.
- [x] Check SQL claims against the 318 saved Host A plan summaries and raw exports.
- [x] Prepare a source-linked measured chapter and presenter script/Q&A.
- [x] Record dataset/build differences and unresolved operational evidence.
- [ ] Read Jerico's assembled final report and presentation deck.
- [ ] Record draft-specific corrections and verify that they were applied.
- [ ] Record final SQL-section disposition against an identified draft revision.

No assembled report/deck or link was identified in current main `78d2ba9`,
the inspected report/presentation issues #25/#26, or the inspected open PR list.
The final draft may exist outside those locations. Its absence from this
inventory is not evidence that Jerico has not prepared it. The draft's location
and revision are required before completing the last three items.

Reviewed source material:

- [Final benchmark summary](../../results/final/SUMMARY.md), including PR #87's
  corrected joint pool/gzip attribution.
- [Ablation report](../../results/final/ablation-report.md) and
  [gate report](../../results/final/gate-report.md).
- [Measured SQL chapter](../report/sql-host-a-analysis.md) and
  [preserved audit/extraction](../../results/jc-host-a-review-2026-12-19/README.md).
- [Local full-size validation in PR #85](https://github.com/aidantiu/DBMS-Larp/pull/85),
  kept distinct from Host A's synthetic baseline.

## Required checks on the assembled report and deck

These are acceptance checks for the forthcoming draft, not claims that an
unseen draft contains these errors. Apply them to captions and speaker notes as
well as prose. The evidence below has been reviewed; draft compliance is pending.

| Check | Evidence-backed wording or requirement | Source |
| --- | --- | --- |
| Dataset and provenance | Host A benchmark export uses the synthetic fallback; local mixed/calibrated candidates retain separate source hashes, counts and IDs | [SQL chapter](../report/sql-host-a-analysis.md), PRs #82/#83/#85 |
| Plan versus API time | Label saved EXPLAIN execution ms separately from server/client workload p95/p99; whole-ladder averages mix passing and overloaded rungs | [Ablation report](../../results/final/ablation-report.md) |
| Attribution | A1b removes seeded bloat separately. A6 combines normalization/index changes. Pool 16 and gzip changed together; single samples do not establish isolated causal speedups | [Summary](../../results/final/SUMMARY.md), [SQL analysis](../report/sql-host-a-analysis.md) |
| Search semantics | Explain substring/trigram versus full-text semantics at A7; identical search strings do not guarantee identical results | [SQL plan discussion](../report/sql-host-a-analysis.md#plan-observations) |
| Partition and heap claims | Channel pages execute one partition; guild search executes 16. A11 leaderboard Heap Fetches is 65; absent counters are unreported | [Selected plan extraction](../../results/jc-host-a-review-2026-12-19/measured-review.json) |
| Bucket/write tradeoff | Preserve observed A11 rank/write results and server-lock/trigger cost. Single-row rollback plans and fixture burst tests do not establish Host A concurrent-write acceptance | [SQL plan discussion](../report/sql-host-a-analysis.md#plan-observations) |
| Throughput and gate | Knee 300 RPS, fallback 210. Report three passes/two failures among five non-invalid runs; median server p95 43.6 ms, p99 85.7 ms, p95 spread 39.4–361.1 ms | [Gate report](../../results/final/gate-report.md) |
| Validity and monitoring | Preserve dirty early captures, mixed commits, historical cursor-equivalence gap and two empty monitoring files. The k6 median arithmetic alone does not sign off the official API histogram | [Evidence audit](../../results/jc-host-a-review-2026-12-19/plan-audit.json), [chapter](../report/sql-host-a-analysis.md#workload-result-and-gate-qualification) |
| Scope and traceability | Every performance number points to the corresponding result/plan. Mode 3 and complete Host A migration/restore/Match Burst acceptance need their own evidence | [Jerico's acceptance issue #25](https://github.com/aidantiu/DBMS-Larp/issues/25), [remaining evidence](../report/sql-host-a-analysis.md#remaining-operator-acceptance) |

## Operator evidence still outstanding in this export

Aidan supplies or explains the dirty A0/A1 captures and changing builds, confirms
the deployed cursor selects the matching page/sentinel, reconciles official
histogram coverage and provides the missing Host A A6/A8 migration, restore/space
and concurrent Match Burst evidence. JC reviews the new artifacts and updates
the chapter if their findings change. None of those are inferred from the local
candidate or a frontend mode switch.

Those gaps limit performance acceptance under #20. They do not prevent presenting
the saved observations honestly with the limitations stated.

## Complete when the draft arrives

Record its URL/path and revision or commit here. For each actual issue, record
the section/slide, existing claim, source-backed correction and resolution.
Review the revised artifact before changing the final disposition. If a claim
still lacks evidence, retain the qualification or remove that claim rather than
marking the whole SQL section approved.

Current disposition: **source-evidence review complete; assembled report/deck
review pending draft access**. The [presenter handoff](../report/jc-sql-presenter-handoff.md)
is ready for Joshua/Jerico to use. Report integration and instructor-specific
absence arrangements remain unconfirmed.
