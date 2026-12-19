---
owner: Jerico
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Review of PR #95 (ADR index, progress note, presentation outline)

Checked against `main` at `1781373` and `results/final/`.

## Verified

- Every file the PR links exists on `main`.
- Run `20261218T183134Z-998823` matches Prometheus snapshot `1797618694` (2026-12-18 18:31:34 UTC).
- The CPU claim matches the snapshots: Postgres at about 2.4 to 2.5 vCPU, throttled in about 100% of periods, buffer hits about 96%.
- The ADR index change is correct: ADR-0030 added, ADR-0025 marked as amended.
- The gate is described as the median of five valid runs (three pass, two fail), as in [the summary](../../results/final/SUMMARY.md).

## Fixed in this PR

1. The gate Q&A row linked `gate-report.md`, which is stale (knee 200, gate 140 RPS). It now links the summary (knee 300, gate 210 RPS).
2. The Mode 2 finding said the stall happens "because" Postgres reaches its CPU quota. The data shows the two coincide; no `pg_stat_statements` profile of a Mode 2 run exists. The wording now says "consistent with" and names the gap, in the progress note and the Q&A.

## Open

- `results/final/gate-report.md` still needs regenerating so it agrees with the summary.
- Slide 1 says tuning reached 300 RPS. The ablation build's knee stayed at 200 RPS from A8 to A11; the step to 300 came with pool 16 and gzip, which changed together ([summary](../../results/final/SUMMARY.md)).
- To establish where the Postgres CPU goes, reset `pg_stat_statements` and capture it after a 5-minute A11 run at 300 to 400 RPS.
