---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0023
title: "postgres_exporter gets 0.2 vCPU"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-container-limits
---

# ADR-0023: postgres_exporter gets 0.2 vCPU

## Planned

`postgres_exporter` at 0.1 vCPU and 64 MB; container quotas add up to exactly 4.0 vCPU.

## Actual

`postgres_exporter` gets 0.2 vCPU. Quotas add up to 4.1 vCPU on the 4-vCPU VM.

## Why it drifted

At idle, Grafana showed the exporter CPU-throttled in 10% to 13% of periods at 0.1 vCPU (2026-12-14). Under load, with `pg_stat_statements` on, a starved exporter misses scrapes exactly when the numbers matter.

## Decision

- `postgres_exporter`: 0.2 vCPU, 64 MB.
- Postgres keeps 2.5 vCPU and the API 1 vCPU, so the system under test is unchanged.
- The 0.1 vCPU oversubscription is accepted: the exporter runs a few hundred milliseconds every 10 s.

## Consequences

Fewer missed Postgres scrapes. Reports show the exporter's own CPU next to Postgres's, so any contention is visible.

## Evidence

Grafana "DBMS / Host A", panel "CPU throttled periods", 2026-12-14 16:40 to 17:10: postgres_exporter 9.7% to 12.8%.
