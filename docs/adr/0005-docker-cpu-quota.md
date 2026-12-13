---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0005
title: "Docker CPU quota without core pinning; throttling measured"
date: 2026-12-13
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-container-limits
---

# ADR-0005: Docker CPU quota without core pinning; throttling measured

## Planned

Spec v1 / initial decision. Postgres gets 4 vCPU of Docker CPU quota with no core pinning.

## Actual

No drift from the initial decision; built as stated under Decision.

## Why it drifted

Docker enforces a CPU quota in 100 ms windows, and a container that uses up its share waits for the next window. With 4 vCPU the tuned modes have headroom, while 512 MB keeps memory as the bottleneck.

## Decision

CPU is limited by quota, not pinning. Throttled periods (`container_cpu_cfs_throttled_periods_total` from cAdvisor) are reported for every run, and Mode 1 is expected to hit them.

## Consequences

Container quotas total 7.5 vCPU, which fits the droplet. Benchmark reports include throttling per run.

## Evidence

None yet; decision made at spec time.
