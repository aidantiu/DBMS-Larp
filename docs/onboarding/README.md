---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Onboarding

Start here on your first day. The set takes about 30 minutes to read and 15 to set up.

| Order | Doc | Time | What you get |
| --- | --- | --- | --- |
| 1 | [Project overview](01-project-overview.md) | 10 min | What we are building, why, and the numbers we must hit |
| 2 | [Local setup](02-local-setup.md) | 15 min | A running Postgres on your laptop that matches Host A's limits |
| 3 | [Project map](03-project-map.md) | 10 min | Every part of the repo, who owns it, and how the parts connect |
| 4 | [Working agreements](04-working-agreements.md) | 10 min | Branches, pull requests, ADRs, the architecture-first gate, and secrets |
| 5 | [First exercise](05-first-exercise.md) | 11 min | Read your first query plan, add an index and hand off the result |

After these, read [the high-level spec](../00-high-level-spec.md) once, then your own file in [docs/roles/](../roles/README.md). The spec and role files are the source of truth. If an onboarding doc disagrees with them, the spec wins and you should tell Jerico.

## The five things to remember

1. We are proving database engineering with an **ablation ladder**: one change per step, each step benchmarked alone.
2. The gate is **1,000 requests/s** of mixed traffic, **server-side p95 under 100 ms**, **errors under 1%**, with correct results.
3. The system under test is Postgres 17 with **4 vCPU of quota and 512 MB** of memory on Host A. Only Aidan touches Host A.
4. **Architecture first.** No application code merges before its design is written and approved.
5. **Evidence or it didn't happen.** Every performance claim links to a results file or an `EXPLAIN (ANALYZE, BUFFERS)` plan.

## Key dates

| Date | Milestone |
| --- | --- |
| Mon 14 Dec | Kickoff, infrastructure up, schemas drafted |
| Tue 15 Dec | Full seed loaded, read endpoints for Modes 1 and 2 |
| Wed 16 Dec | All endpoints A0 to A11, first 1,000 RPS run on Mode 2 |
| Thu 17 Dec | Gate result, `freeze` branch, overnight ablation runs |
| Fri 18 Dec | Feature freeze at 12:00, report and deck |
| Sat 19 Dec | Rehearsal at 09:00, delivery |

The full plan is in [Scope and build sequence](../00-high-level-spec.md#scope-and-build-sequence).
