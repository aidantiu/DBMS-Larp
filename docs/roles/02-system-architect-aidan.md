---
owner: Aidan
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# 02 System architecture and monitoring: Aidan

System architect, monitoring

## Mission

Own the high-level spec and make every benchmark number trustworthy: isolated hosts, controlled resources, repeatable runs, and metrics that explain each result.

## Reads first

All of [`00-high-level-spec.md`](../00-high-level-spec.md). This role is the approver for architecture, infrastructure and targets.

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| `infra/host-a/docker-compose.sut.yml` | 1 | All Host A containers start with the limits in Infrastructure and database host; `postgresql.conf` loaded |
| `infra/host-b/docker-compose.monitoring.yml` | 1 | Prometheus scrapes every Host A target; Grafana opens with provisioned dashboards |
| k6 runner service (`loadtest/runner/`) | 3 | Admin console starts a signed run and streams live RPS and p95 |
| Ablation run script (`loadtest/run-step.sh`) | 3 | One command runs reset, migrate, vacuum, restart, warm-up, ladder, and saves results |
| Grafana dashboards | 3 | Four dashboards below, provisioned from JSON in the repo |
| Gate review | 4 | Results table for every mode and step, signed off with Daniel and Joshua |

## Interfaces

- **Needs:** schema and ablation migrations from JC; k6 scenario scripts from Daniel; `/metrics` from the Go API (James Russel, Daniel, Xian); HMAC scheme from Xian.
- **Provides:** running environments on both hosts, the benchmark harness, dashboards, results files, ADR approvals.

## Low-level design

### Network and ports (Host A, reachable from Host B over Tailscale only)

| Service | Port | Scraped by Host B |
| --- | --- | --- |
| Go API instance 1, 2 | 8080, 8082 | Yes, `/metrics` every 2 s |
| PgBouncer | 6432 | No |
| Postgres | 5432 | No (local to Host A only) |
| Redis | 6379 | No (local to Host A only) |
| `postgres_exporter` | 9187 | Yes, every 10 s |
| cAdvisor | 8088 | Yes, every 5 s |

On Host B (Raspberry Pi 4B, 4 GB): Prometheus 9090, Grafana 3000, k6 runner 7070, node\_exporter 9100. Memory budget and run-validity rules are in [Host B: Raspberry Pi 4B](../00-high-level-spec.md#host-b-raspberry-pi-4b-4-gb) in the high-level spec.

### Prometheus jobs

- `api`: both API instances, 2 s interval. Histograms `http_request_duration_seconds` labelled by route, mode and step, plus `db_query_duration_seconds`.
- `postgres`: exporter, 10 s interval, with `pg_stat_statements` queries limited to the top 50 statements.
- `cadvisor`: 5 s interval, keeping only `container_cpu_*`, `container_memory_*` and `container_cpu_cfs_throttled_*` series.

### Grafana dashboards

1. **API latency:** p50, p95, p99 and RPS by route, mode and step; error rate.
2. **Postgres:** CPU, buffer hit ratio, temp bytes, lock waits, deadlocks, autovacuum runs, top statements.
3. **Containers:** CPU use against quota, throttled periods, memory against limit, for every Host A container.
4. **Ablation compare:** one panel per step, same axes, for side-by-side reading.

### k6 runner API

- `POST /runs` with body `{preset, mode_or_step, rate_ladder, duration}` and an HMAC-SHA256 header (Xian's scheme). Returns a run ID.
- `GET /runs/{id}/stream`: server-sent events with RPS, p95 and error rate every second.
- `GET /runs/{id}`: final summary. The runner also writes it to `results/<step>/<run-id>.json`.
- One run at a time. A second request gets `409`.

### Ablation run script

For each step: apply that step's migration (JC), `VACUUM (ANALYZE)`, `CHECKPOINT`, restart Postgres, warm up for 60 s at 25%, run the rate ladder 3 times, save k6 summaries, Prometheus snapshots and EXPLAIN plans to `results/<step>/`.

### Host A provisioning (`infra/do/`)

Host A is created once on Monday afternoon, after Joshua's account tasks, and runs until Joshua deletes it after delivery on Saturday (ADR-0017).

1. `doctl auth init` with the operator token from Joshua. Confirm the size slug for the 8 vCPU, 16 GB CPU-Optimized plan with `doctl compute size list`.
2. Create the droplet:

```bash
sed "s|__TS_AUTHKEY__|$TS_AUTHKEY|" infra/do/cloud-init.yaml > /tmp/host-a-init.yaml
doctl compute droplet create host-a \
  --region sgp1 --size c-8 --image ubuntu-24-04-x64 \
  --ssh-keys "$(doctl compute ssh-key list --format FingerPrint --no-header | paste -sd, -)" \
  --tag-names dbms-capstone --user-data-file /tmp/host-a-init.yaml --wait
rm -f /tmp/host-a-init.yaml
```

`infra/do/cloud-init.yaml` installs Docker and Tailscale and joins the tailnet as `host-a`:

```yaml
#cloud-config
runcmd:
  - curl -fsSL https://get.docker.com | sh
  - curl -fsSL https://tailscale.com/install.sh | sh
  - tailscale up --authkey=__TS_AUTHKEY__ --hostname=host-a
```

3. SSH in, clone the repo to `/opt/dbms` with a read-only deploy key, and run `./infra/host-a/start.sh`.
4. Verify the disk limits with `fio`.

`infra/host-a/start.sh` (runs on the droplet):

```bash
#!/usr/bin/env bash
set -euo pipefail
cd /opt/dbms
docker compose -f infra/host-a/docker-compose.sut.yml up -d
```

Deploying a change: `ssh root@host-a 'cd /opt/dbms && git pull --ff-only && ./infra/host-a/start.sh'`.

`infra/do/teardown.sh` (Joshua runs it on Saturday after delivery):

```bash
#!/usr/bin/env bash
# Deletes Host A. Billing for it stops only after this.
set -euo pipefail
doctl compute droplet delete --tag-name dbms-capstone --force
sleep 10
if doctl compute droplet list --tag-name dbms-capstone --format ID --no-header | grep -q .; then
  echo "ERROR: Host A still exists. Open the DigitalOcean console now."; exit 1
fi
echo "Host A deleted. Check the billing page: nothing else should be listed."
```

## Tasks by phase

- [ ] Mon 14 Dec: create Host A on DigitalOcean once Joshua's account is ready; both compose files, `postgresql.conf`, Prometheus config, Grafana provisioning; `Pi on a 64-bit OS with a USB SSD and wired Ethernet; verify the disk limits with fio`
- [ ] Tue 15 Dec: seed with Ethan unthrottled, then apply limits with `docker update`; k6 runner
- [ ] Wed 16 Dec: run script, four dashboards, first Mixed Traffic run on Mode 2
- [ ] Thu 17 Dec: gate runs with Daniel; start the overnight ablation run
- [ ] Fri 18 Dec: results table for every mode and step; ADR sweep with Jerico
- [ ] Sat 19 Dec: demo environment on standby
- [ ] Ongoing: approve or reject ADRs the same day

## Risks and open questions

- If Host A has fewer than 8 threads, the quotas oversubscribe the CPU. Fallback: one API instance and A9 skipped (needs an ADR).
- A Tailscale relay instead of a direct link adds latency to client-side p95. The gate uses server-side p95 for this reason.
- The Raspberry Pi may not reach 3,000 RPS. Check its CPU and k6 `dropped_iterations` on Wednesday's first run; if it falls short, move that preset to a teammate's laptop and record an ADR.
- Prometheus, the k6 runner and the frontend use the Tailscale name host-a, never an IP, so a rebuilt droplet needs no config changes.
- A forgotten droplet drains the credit. Run `make host-a-down` after every milestone and at the end of every day; the 01:00 watchdog is only the safety net.
