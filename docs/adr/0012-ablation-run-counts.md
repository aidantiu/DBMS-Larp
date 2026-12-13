---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0012
title: "Ablation steps run once at 2-minute holds; gate runs keep 3 repeats at 5 minutes"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#benchmark-methodology
---

# ADR-0012: Ablation steps run once at 2-minute holds; gate runs keep 3 repeats at 5 minutes

## Planned

Hold 5 minutes for gate runs of Modes 1 to 3; ablation steps run at the same procedure.

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

The overnight ablation run takes about 6 hours: 15 steps, each with resets and a rate ladder at 2-minute holds.

## Decision

Ablation steps run once with a 2-minute hold per rate. Gate runs of Modes 1 to 3 are repeated 3 times with 5-minute holds, reporting the median p95 and the spread.

## Consequences

Ablation results have no spread estimate; gate results do.

## Evidence

None yet; decision made at spec time.
