---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0011
title: "Scope cut for the 19 December 2026 deadline"
date: 2026-12-13
author: Joshua
approver: Joshua
spec_section: docs/00-high-level-spec.md#scope-and-build-sequence
---

# ADR-0011: Scope cut for the 19 December 2026 deadline

## Planned

The project is due Saturday 19 December 2026, five working days from Monday 14 December.

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

The deadline. To fit, the frontend is built in parallel against mocked endpoints from the API contract instead of waiting for the benchmark gate.

## Decision

Mode 3 (A12, A13) becomes Should. Cut: emoji reactions, online presence, real-time delivery over SSE, embedded Grafana panels (linked instead), and the managed Postgres run.

## Consequences

A day-by-day plan applies, with feature freeze Friday 18 Dec at 12:00. If the gate fails on Thursday, the 70% fallback applies and effort moves to the report.

## Evidence

None yet; decision made at spec time.
