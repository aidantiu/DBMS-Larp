---
owner: Aidan (approves), Jerico (curates)
status: Superseded by ADR-0019
spec_version: 2
last_updated: 2026-12-14
id: ADR-0017
title: "Host A runs continuously until delivery, then is deleted"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-on-digitalocean
---

# ADR-0017: Host A runs continuously until delivery, then is deleted

## Planned

Daily start/stop scripts, the `pgdata` volume and a watchdog (as implied by the dropped items).

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

A droplet bills until it is deleted, even when powered off, so powering it off saves nothing.

## Decision

Host A runs continuously from Monday afternoon until Joshua deletes it after delivery on Saturday 19 December with `infra/do/teardown.sh`. Cost is about $6 per day, roughly $36 for the week. Daily start/stop scripts, the pgdata volume and the watchdog are dropped. Nobody powers the droplet off to save money.

## Consequences

Simpler operations and about $36 total. The droplet must be deleted promptly after delivery.

## Evidence

None yet; decision made at spec time.
