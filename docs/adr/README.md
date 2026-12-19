---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# ADR log

`docs/adr/README.md` · owner: Aidan (approves), Jerico (curates)

Every difference between a spec file and the build is recorded here before it merges. An ADR states what was planned, what was built instead, why, and the evidence.

## When an ADR is required

- A table, column, index or partitioning change that differs from the spec
- An endpoint added, removed, or with a changed request or response shape
- A target number changed (RPS, p95, error budget, data volume)
- A technology swapped, added or dropped
- A data source changed, or a licensing or privacy rule changed
- A scope item moved between Must, Should and Could
- An ablation step added, removed, merged or reordered

Bug fixes and refactors that keep behaviour as specified need no ADR.

## Workflow

1. The author adds `docs/adr/NNNN-short-title.md` with status `Proposed` in the same pull request as the change. Numbers are 4 digits, assigned in order.
2. The approver for that change area reviews it (00 High-level spec, Who approves what).
3. On merge, the status becomes `Accepted`, and the affected spec section gets `> Drift: ADR-NNNN (one-line summary)`.
4. A reversed decision keeps its file, marked `Superseded by ADR-XXXX`. A rejected proposal is marked `Rejected` and kept.
5. Every week, Jerico checks that each merged drift has an ADR and updates the index below.
6. Performance claims link to a results file in `results/` or an EXPLAIN plan.

## Template

```markdown
---
id: ADR-NNNN
title: <short decision title>
status: Proposed | Accepted | Superseded by ADR-XXXX | Rejected
date: YYYY-MM-DD
author: <name>
approver: <name>
spec_section: docs/00-high-level-spec.md#<anchor>
---

## Planned
What the spec said, quoted or linked.

## Actual
What was built or decided instead.

## Why it drifted
The constraint, measurement or finding that forced the change.

## Decision
The rule from now on.

## Consequences
What gets better, what gets worse, which role files change.

## Evidence
Links to results/, EXPLAIN plans, benchmark runs or issues.
```

## Index

| ADR | Decision | Status | Date | Approver |
| --- | --- | --- | --- | --- |
| [ADR-0030](0030-slo-p95-200-p99-400.md) | Latency SLO: server-side p95 under 200 ms and p99 under 400 ms, errors under 1%; 100 ms p95 kept as a reported stretch result | Accepted | 2026-12-18 | Aidan |
| [ADR-0029](0029-sql-delivery-and-reproducible-ablation.md) | SQL query registry, staged schemas, exact bucket locking and whole-cluster benchmark resets | Accepted | 2026-12-15 | Aidan, with affected owners |
| [ADR-0028](0028-frontend-draft-branch-exception.md) | Frontend-only branch exception and explicit owner waiver for PR #44; new components, including the operator gateway, remain gated | Accepted | 2026-12-15 | Aidan |
| [ADR-0027](0027-frontend-operator-gateway.md) | Identity/server discovery and loopback operator gateway; browser session/CSRF, per-request mode selection, registry-only monitoring and nonce-bound runner signing | Accepted | 2026-12-14 | Aidan; accepted on Xian's existing scoped comment |
| [ADR-0026](0026-runner-signing-contract.md) | Review the existing runner HMAC protocol, restore planned replay protection and approve a server-side admin signing boundary before frontend implementation | Proposed | 2026-12-14 | Xian |
| [ADR-0025](0025-realistic-latency-targets.md) | Gate stays 1,000 RPS but server-side p95 < 100 ms and errors < 1%; preset targets relaxed; runs where the laptop was the limit are marked invalid (latency target amended by ADR-0030) | Accepted | 2026-12-14 | Aidan |
| [ADR-0024](0024-host-a-nightly-shutdown.md) | Host A is deallocated nightly 02:00 to 09:00 Hong Kong time (amended 2026-12-17: schedules removed, Host A off by default, started by hand only when needed) | Accepted | 2026-12-14 | Aidan |
| [ADR-0023](0023-postgres-exporter-cpu.md) | `postgres_exporter` gets 0.2 vCPU (quotas total 4.1 on 4 vCPU) | Accepted | 2026-12-14 | Aidan |
| [ADR-0022](0022-seeded-bloat-for-mode-1.md) | Mode 1 `*_raw` tables start bloated (autovacuum off, `seeder bloat`); new step A1b removes the bloat | Accepted | 2026-12-14 | Aidan |
| [ADR-0021](0021-k6-runs-on-aidans-laptop.md) | k6 and the load runner run on Aidan's laptop, not the Pi | Accepted | 2026-12-14 | Aidan |
| [ADR-0020](0020-host-b-homelab-monitoring.md) | Host B monitoring reuses the homelab kube-prometheus-stack (platform-gitops); other homelab workloads scaled to zero for the week | Accepted | 2026-12-14 | Aidan |
| [ADR-0019](0019-host-a-azure-d4as-v5.md) | Host A is an Azure `Standard_D4as_v5` (4 vCPU, 16 GB) with a 3,000 IOPS Premium SSD v2 data disk in East Asia on Aidan's Azure free-trial credit; one API instance, no PgBouncer, A9 skipped, lighter presets | Accepted | 2026-12-14 | Aidan |
| [ADR-0018](0018-architecture-first-gate.md) | Hard gate: architecture, interfaces and low-level design are written and approved before any low-level application code merges | Accepted | 2026-12-14 | Aidan |
| [ADR-0017](0017-host-a-runs-until-delivery.md) | Host A runs continuously until delivery (about $36), then is deleted; daily start/stop scripts, the pgdata volume and the watchdog are dropped | Superseded by ADR-0019 | 2026-12-14 | Aidan |
| [ADR-0016](0016-host-a-digitalocean.md) | Host A is a DigitalOcean CPU-Optimized droplet (8 dedicated vCPU, 16 GB, sgp1) on Joshua Mistal's student credit (run schedule in ADR-0017) | Superseded by ADR-0019 | 2026-12-14 | Aidan |
| [ADR-0015](0015-disk-throttle.md) | Postgres disk throttled to 3,000 IOPS and 125 MB/s each way | Accepted | 2026-12-14 | Aidan |
| [ADR-0014](0014-host-b-raspberry-pi.md) | Host B is a Raspberry Pi 4B (4 GB); runs are invalid if the Pi passes 80% CPU or k6 drops iterations | Accepted | 2026-12-14 | Aidan |
| [ADR-0013](0013-server-leaderboards-only.md) | Server leaderboards only; no global rating | Accepted | 2026-12-14 | Joshua |
| [ADR-0012](0012-ablation-run-counts.md) | Ablation steps run once at 2-minute holds; gate runs keep 3 repeats at 5 minutes | Accepted | 2026-12-13 | Aidan |
| [ADR-0011](0011-scope-cut-for-deadline.md) | Scope cut for the 19 December 2026 deadline: Mode 3 becomes Should; reactions, presence, SSE, Grafana embeds and the managed Postgres run are cut; frontend built in parallel against mocks | Accepted | 2026-12-13 | Joshua |
| [ADR-0010](0010-drop-riot-api.md) | Riot API dropped; data comes only from Oracle's Elixir and Leaguepedia | Accepted | 2026-12-13 | Ethan |
| [ADR-0009](0009-denormalized-baseline-name.md) | Baseline is called "denormalized baseline", not "0NF" | Accepted | 2026-12-13 | Aidan |
| [ADR-0008](0008-real-data-with-synthetic-expansion.md) | Leaderboards use real pro League of Legends results plus labelled synthetic expansion | Accepted | 2026-12-13 | Aidan |
| [ADR-0007](0007-rank-tie-break.md) | Rank tie-break: higher MMR, then higher `user_id` | Accepted | 2026-12-13 | JC |
| [ADR-0006](0006-ablation-ladder.md) | Results are reported as an ablation ladder, one change per step | Accepted | 2026-12-13 | Aidan |
| [ADR-0005](0005-docker-cpu-quota.md) | Docker CPU quota without core pinning; throttling measured | Accepted | 2026-12-13 | Aidan |
| [ADR-0004](0004-self-hosted-postgres.md) | Self-hosted Postgres (4 vCPU, 512 MB) is the system under test; managed Postgres optional | Accepted | 2026-12-13 | Aidan |
| [ADR-0003](0003-pass-gate.md) | Pass gate is 1,000 RPS mixed traffic, p95 < 50 ms, errors < 0.1% | Superseded by ADR-0025 | 2026-12-13 | Aidan |
| [ADR-0002](0002-exact-ranks.md) | Ranks are exact at read time | Accepted | 2026-12-13 | Aidan |
| [ADR-0001](0001-mmr-per-server.md) | MMR is stored per server | Accepted | 2026-12-13 | JC |
