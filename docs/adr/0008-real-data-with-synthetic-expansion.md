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
is entirely synthetic. JC's [takeover PR #79](https://github.com/aidantiu/DBMS-Larp/pull/79)
adds a separate local real-data candidate and a labelled mixed dataset; it does not
replace that deployment. Its synthetic communities retain the existing parametric
model. The [hardening follow-up](../design/data-calibration.md) now implements
chronological empirical league-block expansion, with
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

[Source manifest](../../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json),
[current report chapter](../report/data-pipeline.md), and
[local candidate evidence](../../results/jc-pipeline-2026-12-19/README.md).
These distinguish observed local candidate counts from the deployed fallback and
preserve the distinction between local empirical validation and deployed results.
