---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0024
title: "Host A is deallocated nightly from 02:00 to 09:00 Hong Kong time"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-a-on-azure
---

# ADR-0024: Host A is deallocated nightly from 02:00 to 09:00 Hong Kong time

Amends [ADR-0019](0019-host-a-azure-d4as-v5.md).

## Planned

Host A runs continuously from Monday to Saturday.

## Actual

`infra/azure/schedule.tf` deallocates Host A at 02:00 and starts it at 09:00 Hong Kong time every day, using the budget-cap Automation account. `infra/azure/vm-start.sh` and `vm-stop.sh` override it by hand.

## Why it drifted

Nobody uses Host A overnight; seven hours a night saves about $1.70 a day of trial credit.

## Decision

- Daily schedules `host-a-stop-0200` and `host-a-start-0900` (Asia/Hong_Kong). Containers return by themselves after start (`restart: unless-stopped`).
- **Thursday 17 December:** the overnight ablation run (about 6 hours) needs Host A all night. Before starting it, Aidan disables the stop schedule: `az automation schedule update -g dbms-capstone --automation-account-name dbms-budget-cap -n host-a-stop-0200 --is-enabled false`, and re-enables it Friday.
- Anyone working past 02:00 runs `infra/azure/vm-start.sh` after the shutdown.

## Consequences

About $8 saved over the week. Data on `/data` survives deallocation. Forgetting the Thursday exception kills the ablation run at 02:00.

## Amendment 2026-12-17: off by default

The schedules are removed (`schedule.tf` deleted; `start-host-a` runbook, both schedules and job links destroyed). Host A stays deallocated and is started by hand only when something needs it (deploys, benchmark runs, demo day): `infra/azure/vm-start.sh`, do the work, then `infra/azure/vm-stop.sh`. The budget-cap runbook `deallocate-host-a` stays. This also removes the Thursday stop-schedule exception. Month-to-date spend at the change: about $11.83 of the $40 budget, $10.51 of it compute.

## Evidence

Applied 2026-12-14: schedules `host-a-stop-0200` (next 2026-12-15 02:00 +08:00) and `host-a-start-0900` (next 09:00) enabled.
