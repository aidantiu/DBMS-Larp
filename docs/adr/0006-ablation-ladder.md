---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0006
title: "Results are reported as an ablation ladder, one change per step"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#ablation-ladder
---

# ADR-0006: Results are reported as an ablation ladder, one change per step

## Planned

Spec v1 / initial decision. Ablation ladder A0 to A13: one change per step, each benchmarked on its own.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Each step adds exactly one change to the step before it, so each change's effect is isolated. Steps A0 to A5 keep the denormalized tables; A6 onward use the 3NF schema.

## Decision

Mode 1 is A0, Mode 2 is A11, and Mode 3 is A13. `X-DB-Mode` also takes a step ID such as `A4`. Measured ablation runs go through a script that creates or drops that step's indexes, runs `VACUUM (ANALYZE)`, restarts Postgres, warms up and runs.

## Consequences

Every query at every step needs a saved EXPLAIN plan. Adding, removing, merging or reordering a step requires an ADR.

## Evidence

None yet; decision made at spec time.
