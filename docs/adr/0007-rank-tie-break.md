---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0007
title: "Rank tie-break: higher MMR, then higher user_id"
date: 2026-12-13
author: JC
approver: JC
spec_section: docs/00-high-level-spec.md#schema-and-exact-rank
---

# ADR-0007: Rank tie-break: higher MMR, then higher user_id

## Planned

Spec v1 / initial decision. "Ahead" means higher MMR, with higher `user_id` winning ties.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

SQL and Redis `ZREVRANK` must return the same number for the same player. `ZREVRANK` breaks equal scores by the larger member, and zero-padding `user_id` to 20 digits makes that the larger `user_id`, with no score encoding.

## Decision

Order is `mmr DESC, user_id DESC` everywhere. The rank index is `CREATE INDEX ON player_ratings (server_id, mmr, user_id)`.

## Consequences

SQL and Redis ranks match exactly. Redis members are zero-padded to 20 digits.

## Evidence

None yet; decision made at spec time.
