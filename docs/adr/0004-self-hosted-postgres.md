---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0004
title: "Self-hosted Postgres (4 vCPU, 512 MB) is the system under test; managed Postgres optional"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#managed-postgres
---

# ADR-0004: Self-hosted Postgres (4 vCPU, 512 MB) is the system under test; managed Postgres optional

## Planned

Spec v1 / initial decision. The system under test is a self-hosted PostgreSQL container on Host A with 4 vCPU of CPU quota and 512 MB of memory. Managed Postgres is an optional extra run.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Neon cannot pair several cores with 512 MB (RAM is fixed at 4 GB per vCPU, smallest compute 0.25 vCPU with 1 GB). Supabase's 512 MB tier cannot hold a data set of several GB, and its shared CPU makes repeated runs vary. Neither lets you set `shared_buffers`, restart freely or read throttling metrics, and every request would carry a network round trip to the provider.

## Decision

The self-hosted container is the system under test. The managed run is optional and was cut for the 19 December deadline (ADR-0011). If revived, the Go API runs on a VPS in the same region as the database, with a fixed compute size and scale-to-zero and autoscaling off, and results are reported as a separate comparison.

## Consequences

Full control of `postgresql.conf`, restarts and container throttling metrics. No managed-provider comparison in the main results.

## Evidence

None yet; decision made at spec time.
