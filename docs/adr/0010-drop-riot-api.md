---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0010
title: "Riot API dropped; data comes only from Oracle's Elixir and Leaguepedia"
date: 2026-12-13
author: Ethan
approver: Ethan
spec_section: docs/00-high-level-spec.md#leaderboard-data-real-league-of-legends-results
---

# ADR-0010: Riot API dropped; data comes only from Oracle's Elixir and Leaguepedia

## Planned

Spec v1 / initial decision. Only Oracle's Elixir and Leaguepedia are used.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Oracle's Elixir is free for non-commercial use with credit; Leaguepedia is CC BY-SA with credit and rate limits, so it is pulled once and cached.

## Decision

There is no Riot API, so no API key and no ranked-ladder players. Pro players appear under public handles listed on Leaguepedia. The app footer and final report credit both sources. No Riot logos or game art; champion and team names appear as text only.

## Consequences

No API key to manage. Data pipeline role files import only the two sources.

## Evidence

None yet; decision made at spec time.
