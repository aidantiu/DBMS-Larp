---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0002
title: "Ranks are exact at read time"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#schema-and-exact-rank
---

# ADR-0002: Ranks are exact at read time

## Planned

Spec v1 / initial decision. A rank reflects every committed match at read time. No snapshots or periodic refreshes.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Rank is `1 + the number of players in the same server who are ahead`.

## Decision

Rank is exact in every mode. In Mode 3, rank reads for a server with pending outbox rows fall back to SQL, and a checker compares 1,000 random ranks between SQL and Redis every 60 s.

## Consequences

Rank cost grows with server size, which motivates rank buckets (A11) and Redis sorted sets (A12). Role files for rank queries, the outbox and the reconciler follow this rule.

## Evidence

None yet; decision made at spec time.
