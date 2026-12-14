---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0020
title: "Host B monitoring reuses the homelab kube-prometheus-stack"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#host-b-raspberry-pi-4b-4-gb
---

# ADR-0020: Host B monitoring reuses the homelab kube-prometheus-stack

## Planned

A Docker Compose stack on the Pi (`infra/host-b/docker-compose.monitoring.yml`): Prometheus 1 GB, Grafana 256 MB, node_exporter, on wired Ethernet with a USB SSD.

## Actual

The Pi already runs Aidan's k3s homelab with kube-prometheus-stack, managed by Argo CD from `aidantiu/platform-gitops`. Host A is scraped by that Prometheus and shown in that Grafana. The Pi is on Wi-Fi with an SD card.

## Why it drifted

- The homelab left about 730 MB free; a second Prometheus and Grafana would not fit, and port 9100 was taken by the homelab node-exporter.
- Aidan already has a working Grafana and Prometheus there; one place for dashboards is simpler than two.

## Decision

- platform-gitops PRs #214 and #215: jobs `dbms-api` (2 s), `dbms-postgres` (10 s), `dbms-cadvisor` (5 s) at host-a's Tailscale address, an egress NetworkPolicy rule to it, and the "DBMS / Host A" dashboard ConfigMap.
- For the benchmark week every other homelab workload is scaled to zero, including Argo CD and the Prometheus operator, with the replica counts saved by platform-gitops `scripts/homelab.sh`. Prometheus, Grafana and node-exporter stay up. `scripts/homelab.sh start` restores the rest on Saturday.
- The Docker Compose monitoring stack is dropped from this repo.

## Consequences

- Dashboards and scrape jobs change through platform-gitops PRs, and Argo CD (stopped this week) must be started briefly to sync them.
- Prometheus has a 400 MiB limit and a 60 s default interval; the DBMS jobs override the interval.
- Targets use an IP, not `host-a`, because pods can't resolve MagicDNS.
- Wi-Fi and the SD card stay; the Pi's CPU and network are recorded with every run.
- Remove the `dbms-*` jobs, the egress rule and the dashboard after `terraform destroy`.

## Evidence

Prometheus targets on 2026-12-14: `dbms-postgres` and `dbms-cadvisor` up, `dbms-api` down until go-api exists; Grafana serves "DBMS / Host A" (17 panels).
