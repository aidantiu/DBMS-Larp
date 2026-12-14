---
owner: Aidan (approves), Jerico (curates)
status: Superseded by ADR-0025
spec_version: 2
last_updated: 2026-12-14
id: ADR-0003
title: "Pass gate is 1,000 RPS mixed traffic, p95 < 50 ms, errors < 0.1%"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#load-targets
---

# ADR-0003: Pass gate is 1,000 RPS mixed traffic, p95 < 50 ms, errors < 0.1%

## Planned

Spec v1 / initial decision. Modes 2 and 3 must hold 1,000 RPS of mixed traffic for 5 minutes with server-side p95 under 50 ms and errors under 0.1%. The stretch goal is 2,000 RPS.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

The number comes from Little's law: 500 concurrent users each making a request every 0.5 s gives about 1,000 RPS. Real chat users act every 5 to 10 s, so the gate is about 10 times a realistic peak.

## Decision

VU counts are replaced by k6 arrival-rate executors. The gate is judged on server-side p95, with client-side p95 reported next to it. If Mode 2's knee lands below 1,000 RPS, the gate becomes 70% of the measured knee, and the report states this.

## Consequences

Load scenarios and the gate report use arrival rates and server-side p95.

## Evidence

None yet; decision made at spec time.
