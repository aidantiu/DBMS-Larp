---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0021
title: "k6 and the load runner run on Aidan's laptop"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-b-raspberry-pi-4b-4-gb
---

# ADR-0021: k6 and the load runner run on Aidan's laptop

## Planned

The k6 runner (about 2 GB) runs on the Raspberry Pi next to Prometheus and Grafana, and only falls back to a laptop for presets the Pi can't drive.

## Actual

The k6 runner (`loadtest/runner/`) and every k6 preset run on Aidan's laptop, which is on the tailnet. The Pi keeps Prometheus, Grafana and node-exporter only.

## Why it drifted

With the homelab reduced to monitoring (ADR-0020), the Pi has about 1.8 GB free, below k6's 2 GB budget. Wi-Fi and the SD card make the Pi a weak load generator.

## Decision

- The runner listens on Aidan's laptop at port 7070, reachable over Tailscale; the admin console signs requests with Xian's HMAC scheme as before.
- Aidan's laptop is plugged in, sleep is off, and heavy apps are closed during runs.
- A run is invalid if the laptop's CPU passes 80% or k6 reports any `dropped_iterations`.

## Consequences

The Pi no longer limits RPS; the laptop does. Load crosses Manila to Hong Kong, so the gate stays on server-side p95. The laptop's CPU is recorded by hand with each run (Activity Monitor or `top`), since node-exporter only watches the Pi.

## Evidence

None yet; first run Wednesday 16 December.
