---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0001
title: "MMR is stored per server"
date: 2026-12-13
author: JC
approver: JC
spec_section: docs/00-high-level-spec.md#key-decisions
---

# ADR-0001: MMR is stored per server

## Planned

Spec v1 / initial decision. MMR is stored per server in `player_ratings(server_id, user_id, mmr)`. The chat badge shows server rank.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

The rating depends on the whole key `(server_id, user_id)`, which keeps the table valid 3NF.

## Decision

MMR is scoped per server. No global rating exists (see ADR-0013).

## Consequences

Rank queries and the rank index are per server. The chat badge shows server rank. Schema role files follow `player_ratings(server_id, user_id, mmr)`.

## Evidence

None yet; decision made at spec time.
