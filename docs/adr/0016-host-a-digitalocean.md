---
owner: Aidan (approves), Jerico (curates)
status: Superseded by ADR-0019
spec_version: 2
last_updated: 2026-12-14
id: ADR-0016
title: "Host A is a DigitalOcean CPU-Optimized droplet (8 dedicated vCPU, 16 GB, sgp1)"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-on-digitalocean
---

# ADR-0016: Host A is a DigitalOcean CPU-Optimized droplet (8 dedicated vCPU, 16 GB, sgp1)

## Planned

Host A hosts the system under test; the open item records a DigitalOcean droplet with 8 vCPU and 16 GB.

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

Dedicated vCPUs keep neighbouring tenants from adding noise to the benchmarks. The quotas add up to 7.5 vCPU, which fits 8 vCPU and 16 GB.

## Decision

Host A is one DigitalOcean CPU-Optimized droplet (8 dedicated vCPU, 16 GB, 100 GB SSD) in Singapore (`sgp1`), paid from the GitHub Student Developer Pack credit on Joshua Mistal's account, at about $0.25 per hour. Only Aidan and Joshua hold SSH access and the DigitalOcean token. Run schedule is in ADR-0017.

## Consequences

Cost sits well inside the $200 credit. Deploys pull and restart containers rather than editing on the droplet.

## Evidence

None yet; decision made at spec time.
