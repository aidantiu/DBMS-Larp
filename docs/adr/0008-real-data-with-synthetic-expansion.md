---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-19
id: ADR-0008
title: "Leaderboards use real pro League of Legends results plus labelled synthetic expansion"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#leaderboard-data-real-league-of-legends-results
---

# ADR-0008: Leaderboards use real pro League of Legends results plus labelled synthetic expansion

## Planned

Spec v1 / initial decision. Leaderboards are built from real professional League of Legends match results, and every rating comes from replaying those results. Chat messages stay synthetic.

## Actual

The accepted decision still requires real sources and empirical synthetic expansion.
The deployed Host A fallback from [PR #61](https://github.com/aidantiu/DBMS-Larp/pull/61)
is entirely synthetic. The real-data importer on main is
[PR #81](https://github.com/aidantiu/DBMS-Larp/pull/81): `seeder gen --oracle`, with
its input files listed in [`data/raw/MANIFEST.json`](../../data/raw/MANIFEST.json).
JC's [PR #79](https://github.com/aidantiu/DBMS-Larp/pull/79) was closed unmerged; its
separate importer and local candidate are kept only as independent validation evidence.
Neither replaces the deployment. The [hardening follow-up](../design/data-calibration.md)
to PR #81 implements chronological empirical league-block expansion, with
[full-size local verification](../../results/jc-calibration-2026-12-19/README.md).
It samples source rosters, outcomes and durations jointly, replaying ratings from
1,500. Partial blocks, reused members and inactive memberships change marginal
rating/streak distributions; exact population fit is not claimed. Owner review
of this method and any new Host A dataset/baseline remain acceptance steps.
This records implementation status; it does not approve a reduction of the decision.

## Why it drifted

Real pro data is far smaller than 100,000 users and 500,000 matches. The synthetic
fallback was delivered separately from real source import. JC's 19 December
takeover records measured source counts in the data-pipeline role and report;
the subsequent empirical expansion is implemented and measured locally, awaiting
owner review and deployment selection.

## Decision

The remainder is generated from real distributions (game length, result streaks, rating spread). Every generated row carries `is_synthetic = true`, and each benchmark reports the real-to-synthetic split.

## Consequences

Seed volumes are 100,000 users and 500,000 matches. Data pipeline role files record real counts.

## Evidence

[Importer input manifest](../../data/raw/MANIFEST.json) (PR #81),
[current report chapter](../report/data-pipeline.md), the
[empirical expansion evidence](../../results/jc-calibration-2026-12-19/README.md), and the PR #79
[independent validation evidence](../../results/jc-pipeline-2026-12-19/README.md)
with its [source manifest](../../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json).
These distinguish the main importer, the independent candidate's counts and the
deployed fallback, and local empirical validation from deployed results.
