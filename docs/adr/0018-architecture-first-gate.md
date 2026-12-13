---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0018
title: "Architecture-first hard gate before low-level application code"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#architecture-first-gate
---

# ADR-0018: Architecture-first hard gate before low-level application code

## Planned

The spec set no order between architecture work and application code; the frontend was already planned to build against mocks in parallel.

## Actual

Architecture, interfaces and low-level design come first for every component, as a hard gate.

## Why it drifted

With five working days and eight people building in parallel, code written before its architecture and contracts are fixed risks rework and integration failures late in the week.

## Decision

No low-level application code is merged until its architecture, interfaces and low-level design are written in the repo and approved by the approver for that change area. Pull requests that add application code link the documents they build on. Spikes stay on unmerged branches. Frontend mocks come only from the approved API contract.

## Consequences

Integration risk drops. Coding starts later for each component, so Monday's architecture and contract work is on the critical path. All role files are bound by the gate.

## Evidence

None yet; decision made at spec time.
