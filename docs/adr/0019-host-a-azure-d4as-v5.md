---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0019
title: "Host A is an Azure Standard_D4as_v5 in East Asia, provisioned with Terraform"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-on-azure
---

# ADR-0019: Host A is an Azure Standard_D4as_v5 in East Asia, provisioned with Terraform

Supersedes [ADR-0016](0016-host-a-digitalocean.md) and [ADR-0017](0017-host-a-runs-until-delivery.md). Amends [ADR-0015](0015-disk-throttle.md).

## Planned

A DigitalOcean CPU-Optimized droplet (8 dedicated vCPU, 16 GB, `sgp1`) on GitHub Student Developer Pack credit, about $36 for the week, deleted after delivery. Container quotas totalled 7.5 vCPU: Postgres 4, two API instances, PgBouncer. Disk throttled by Docker to 3,000 IOPS and 125 MB/s. Gate 1,000 RPS with a 2,000 RPS stretch goal; Thundering Herd at 3,000 RPS; ladder up to 2,000 RPS.

## Actual

Host A is one Azure `Standard_D4as_v5` VM (4 vCPU, 16 GB, AMD, not burstable) in East Asia (Hong Kong), zone 1, on Aidan's Azure free-trial subscription (quota ID `FreeTrial_2014-09-01`, spending limit on), created with Terraform in `infra/azure/`. Postgres data sits on a Premium SSD v2 data disk provisioned at 3,000 IOPS and 125 MB/s.

## Why it drifted

- DigitalOcean left the Student Developer Pack: redemptions closed on 31 July 2026 and all credits expired on 1 August 2026 ([GitHub announcement](https://github.com/orgs/community/discussions/201240)).
- The team has no budget. Aidan's Azure free trial has the spending limit on, so Azure stops resources instead of charging the card. Oracle Always Free was rejected as too hard to operate; Google Cloud's trial needs a $50 card authorization.
- Microsoft returns `NotAvailableForSubscription` for `Standard_D4as_v5` (and the other 4 vCPU, 16 GB D sizes) in Southeast Asia for this subscription. East Asia offers it in zones 1 to 3 with the 4-vCPU quota free, and offers Premium SSD v2.
- `Standard_D4as_v5` costs $0.238 per hour in East Asia (Azure Retail Prices API), about $28.56 for 120 hours. B-series sizes are burstable (for example `B2ms` has a 30% CPU baseline, [Bv1 sizes](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/bv1-series)) and would distort long benchmark runs.
- Standard SSD disks give up to 500 IOPS at small sizes; Premium SSD v2 is available in East Asia and can be provisioned at exactly 3,000 IOPS and 125 MB/s ([disk types](https://learn.microsoft.com/en-us/azure/virtual-machines/disks-types), [Premium SSD v2](https://learn.microsoft.com/en-us/azure/virtual-machines/disks-deploy-premium-v2)).

## Decision

- Host A: Azure `Standard_D4as_v5`, Ubuntu 24.04, 64 GB Standard SSD OS disk, 64 GiB Premium SSD v2 data disk (3,000 IOPS, 125 MB/s) mounted at `/data`. Runs Monday to Saturday, then `terraform destroy` removes everything.
- Budget: $40/month on the resource group, emails at 25/50/75% actual and 100% forecast; at 100% actual an Automation runbook deallocates Host A.
- Only Aidan has a shell on Host A. The tailnet is Aidan's single Tailscale account (laptop, Host A, Raspberry Pi), which fits the free plan's user limit. Developers build locally and Aidan deploys after merge.
- Container quotas: Postgres 2.5 vCPU and 512 MB, one `go-api` at 1, Redis 0.25, `postgres_exporter` 0.1, cAdvisor 0.15 (4.0 total).
- Cuts to fit the host:
  - PgBouncer and the second API instance are dropped; ablation step A9 is skipped; Mode 2 writes go through `pgxpool`.
  - The 2,000 RPS stretch goal is dropped; the rate ladder tops out at 1,500 RPS.
  - The Thundering Herd preset drops from 3,000 to 1,500 RPS.
- Disk limits come from the Premium SSD v2 provisioning, not Docker `blkio_config`.
- The 1,000 RPS gate stays, with the existing 70%-of-knee fallback.
- If the vCPU quota in East Asia is below 4, a follow-up ADR moves Host A to `Standard_D2as_v5`.

## Consequences

About $31 of the trial credit; the card is never charged while the spending limit is on. Postgres gets 2.5 vCPU instead of 4, so knees land lower and the 70% fallback may apply. The ladder loses A9, and Mode 3's herd target is halved. Client-to-host latency is higher from Manila to Hong Kong than to Singapore, so the gate uses server-side p95. Role files 01, 02 and 05 change.

## Evidence

None yet; the `fio` check and the first Mixed Traffic run go to `results/` on Monday and Wednesday.
