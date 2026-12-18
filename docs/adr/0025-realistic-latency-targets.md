---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0025
title: "Realistic latency targets and run validity checks"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#load-targets
---

# ADR-0025: Realistic latency targets and run validity checks

> Latency targets amended by [ADR-0030](0030-slo-p95-200-p99-400.md): server-side p95 < 200 ms and p99 < 400 ms. Throughput, errors, Match Burst and run validity below still apply.

## Planned

Modes 2 and 3 hold 1,000 RPS of mixed traffic for 5 minutes with server-side p95 under 50 ms and errors under 0.1%. Chat Flood at 1,500 RPS and the Thundering Herd at p95 under 50 ms; Match Burst at p95 under 100 ms.

## Actual

Same 1,000 RPS gate, with server-side p95 under 100 ms and errors under 1%. Client-side p95 is reported with a soft target of 150 ms. Chat Flood drops to 1,000 RPS at p95 under 100 ms, the Herd target is p95 under 100 ms, and Match Burst is p95 under 250 ms. Mode 1's gate and the 70%-of-knee fallback are unchanged.

## Why it drifted

- The load comes from Aidan's laptop in Manila ([ADR-0021](0021-k6-runs-on-aidans-laptop.md)). The direct Tailscale round trip to Host A in Hong Kong measured 36 to 38 ms on 2026-12-14, so client-side p95 can't get under about 40 ms whatever the server does.
- Postgres has 2.5 vCPU, 128 MB of `shared_buffers` and 3,000 IOPS against a data set several times larger than memory. Estimated Mode 2 capacity is 800 to 1,500 RPS at 10 to 40 ms server-side p95 (not measured). A 50 ms ceiling at 1,000 RPS leaves no margin for cache misses or garbage-collection pauses, and 0.1% errors (300 requests in 5 minutes) fails on a few network timeouts from a home connection.
- Match Burst writes 10 player rows and rank buckets per match under Zipf skew; lock waits on hot servers make 100 ms p95 unlikely.

## Decision

| Target | Before | Now |
| --- | --- | --- |
| Gate, Modes 2 and 3 | 1,000 RPS, server p95 < 50 ms, errors < 0.1% | 1,000 RPS, server p95 < 100 ms, errors < 1% |
| Client-side p95 | Reported | Reported; soft target < 150 ms |
| Chat Flood | 1,500 RPS, p95 < 50 ms | 1,000 RPS, p95 < 100 ms, every acknowledged write committed |
| Hot Channel Thundering Herd | Mode 3 p95 < 50 ms | Mode 3 p95 < 100 ms; Mode 2 reported |
| Match Burst | p95 < 100 ms | p95 < 250 ms, zero deadlocks |

A run counts only if the laptop was not the limit. `loadtest/run-step.sh` marks a run invalid (`results/<step>/<run-id>.invalid`, exit code 2) when, on a run that passed its thresholds, k6 dropped any iterations or sent under 95% of the planned requests. Before every ladder run it requires a direct Tailscale path, not a DERP relay.

## Consequences

The gate is reachable on this hardware with margin, and the Mode 1 to Mode 2 difference stays large (Mode 1 still exceeds 2,000 ms at 200 RPS or less). If Wednesday's first Mode 2 run lands well under these targets, the report states the measured numbers next to them; the 70%-of-knee fallback still applies to throughput.

## Evidence

`tailscale ping -c 5 host-a` from Aidan's laptop, 2026-12-14: 36 to 38 ms direct, 44 to 58 ms through DERP (hkg).
