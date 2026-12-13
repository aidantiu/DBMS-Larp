---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0014
title: "Host B is a Raspberry Pi 4B (4 GB); runs are invalid if the Pi passes 80% CPU or k6 drops iterations"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-b-raspberry-pi-4b-4-gb
---

# ADR-0014: Host B is a Raspberry Pi 4B (4 GB); runs are invalid if the Pi passes 80% CPU or k6 drops iterations

## Planned

Host B runs load generation and monitoring.

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

Either the Pi's CPU above 80% or any k6 `dropped_iterations` means the load generator, not Host A, was the limit.

## Decision

Host B is a Raspberry Pi 4B with 4 GB on wired Ethernet, running a 64-bit OS with arm64 images. A run is invalid if the Pi's CPU passes 80% or k6 reports any `dropped_iterations`. If the Pi can't drive a preset (most likely 3,000 RPS Thundering Herd), run k6 from a teammate's laptop on the same LAN and record it in an ADR.

## Consequences

Per-container memory budget on the Pi (Prometheus 1 GB, Grafana 256 MB, k6 about 2 GB, node_exporter 64 MB). The Pi's CPU and network throughput are recorded on every run.

## Evidence

None yet; decision made at spec time.
