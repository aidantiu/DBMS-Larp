---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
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

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Real pro data is far smaller than 100,000 users and 500,000 matches. Ethan measures the real counts first and records them in his role file.

## Decision

The remainder is generated from real distributions (game length, result streaks, rating spread). Every generated row carries `is_synthetic = true`, and each benchmark reports the real-to-synthetic split.

## Consequences

Seed volumes are 100,000 users and 500,000 matches. Data pipeline role files record real counts.

## Evidence

None yet; decision made at spec time.
