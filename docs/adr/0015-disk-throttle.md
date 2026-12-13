---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0015
title: "Postgres disk throttled to 3,000 IOPS and 125 MB/s each way"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#disk-limits
---

# ADR-0015: Postgres disk throttled to 3,000 IOPS and 125 MB/s each way

## Planned

Disk IOPS throttling on Postgres was an open item.

## Actual

See Decision; this replaces the earlier state above.

## Why it drifted

Without a limit, a local NVMe disk would hide the I/O cost the project is meant to show.

## Decision

The Postgres container's disk is throttled to 3,000 IOPS and 125 MB/s each way via `blkio_config`, matching a common cloud SSD baseline. This needs the cgroup v2 `io` controller; Aidan checks with `fio` on Monday that the limit holds and sits below the disk's own ceiling.

## Consequences

Reads hit a realistic disk. Disk IOPS and throughput are recorded against the limits per run.

## Evidence

None yet; decision made at spec time.
