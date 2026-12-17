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
| Host B monitoring in `aidantiu/platform-gitops` ([ADR-0020](../adr/0020-host-b-homelab-monitoring.md)) | 1 | Homelab Prometheus scrapes every Host A target; Grafana shows "DBMS / Host A" |
| k6 runner service (`loadtest/runner/`) | 3 | Admin console starts a signed run and streams live RPS and p95 |
| Ablation run script (`loadtest/run-step.sh`) | 3 | One command runs reset, migrate, vacuum, restart, warm-up, ladder, and saves results |
| Grafana dashboard | 3 | One dashboard with four rows, below, provisioned as a ConfigMap in platform-gitops |
| Gate review | 4 | Results table for every mode and step, signed off with Daniel and Joshua |

## Interfaces

- **Needs:** schema and ablation migrations from JC; k6 scenario scripts from Daniel; `/metrics` from the Go API (James Russel, Daniel, Xian); HMAC scheme from Xian.
- **Provides:** running environments on both hosts, the benchmark harness, dashboards, results files, ADR approvals.

## Low-level design

### Network and ports (Host A, reachable from Host B over Tailscale only)

| Service | Port | Scraped by Host B |
| --- | --- | --- |
| Go API | 8080 | Yes, `/metrics` every 2 s |
| Postgres | 5432 | No (local to Host A only) |
| Redis | 6379 | No (local to Host A only) |
| `postgres_exporter` | 9187 | Yes, every 10 s |
| cAdvisor | 8088 | Yes, every 5 s |

On Host B (Raspberry Pi 4B, 4 GB, k3s): Prometheus in-cluster, Grafana NodePort 30300, node-exporter 9100. The k6 runner listens on Aidan's laptop at 7070 ([ADR-0021](../adr/0021-k6-runs-on-aidans-laptop.md)). Memory budget and run-validity rules are in [Host B: Raspberry Pi 4B](../00-high-level-spec.md#host-b-raspberry-pi-4b-4-gb) in the high-level spec.

### Prometheus jobs

Defined in `components/kube-prometheus-stack/values.yaml` (`additionalScrapeConfigs`) in platform-gitops. Pods can't resolve MagicDNS, so targets use host-a's Tailscale address `100.109.123.110`; a rebuilt VM needs that address updated there.

- `dbms-api`: the API instance, 2 s interval. Histograms `http_request_duration_seconds` labelled by route, mode and step, plus `db_query_duration_seconds`.
- `dbms-postgres`: exporter, 10 s interval, with `pg_stat_statements` limited to the top 50 statements.
- `dbms-cadvisor`: 5 s interval, keeping only `container_cpu_*`, `container_memory_*`, `container_spec_cpu_*` and `container_spec_memory_*` series.

### Grafana dashboards

One dashboard, **DBMS / Host A** (uid `dbms-host-a`), in `components/kube-prometheus-stack/manifests/grafana-dbms-host-a-dashboard-configmap.yaml` in platform-gitops. Filters: mode, step, route. Rows:

1. **API latency (server side)**: p50, p95, p99 and RPS by route, mode and step; error rate (needs a `status` label on `http_request_duration_seconds`); database query p95.
2. **Postgres**: CPU against quota, buffer hit ratio, connections, transactions, temp bytes, deadlocks, locks by mode, dead tuples by table, autovacuum runs, top statements.
3. **Containers on Host A**: CPU use against quota, throttled periods, memory against limit, for every Host A container.
4. **Ablation compare**: one p95 panel and one RPS panel per step, repeated from the `step` label, with fixed axes (0 to 1 s, 0 to 1,200 RPS).

### k6 runner API

Code and signing details: `loadtest/runner/` (Go, stdlib only) and its README. Start it with `cd loadtest/runner && go run .` after setting `K6_RUNNER_HMAC_KEY`.

- Every request carries `X-Timestamp` (Unix seconds, at most 300 s off), a single-use `X-Nonce` (32 lowercase hex characters) and `X-Signature: sha256=<hex>`, the HMAC-SHA256 of `timestamp\nnonce\nMETHOD\npath\nbody`. Xian reviews the scheme.
- `POST /runs` with body `{preset, mode_or_step, rate_ladder, duration}`, where `duration` is the hold per rung. Returns a run ID.
- `GET /runs/{id}/stream`: server-sent events with RPS, p95 and error rate every second.
- `GET /runs/{id}`: final summary. The runner also writes it to `results/<step>/<run-id>.json`.
- One run at a time. A second request gets `409`.

### Ablation run script

`loadtest/run-step.sh <step|mode1|mode2|mode3> [--preset P] [--ladder 100,200,...] [--duration D] [--repeats N] [--dry-run]`, run from Aidan's laptop with the runner up:

1. Move the schema to the target step: apply `db/migrations/ablation/<STEP>.sql` for each step forward, or `<STEP>.down.sql` backward, and record the step in table `ablation_state`. API-only steps (A1, A3, A4, A10, A12, A13) have no file.
2. `VACUUM (ANALYZE)`, `CHECKPOINT`, restart the Postgres container.
3. Warm up for 60 s at 25% of the first rate, and delete that result.
4. Run the ladder: once with 2 minutes per rate for ablation steps, 3 times with 5 minutes for modes ([ADR-0012](../adr/README.md#index)).
5. Save k6 summaries, Prometheus snapshots (Grafana datasource proxy, needs `GRAFANA_TOKEN`) and EXPLAIN plans for `db/queries/` to `results/<step>/`. EXPLAIN runs inside a rolled-back transaction.
6. Check each run ([ADR-0025](../adr/0025-realistic-latency-targets.md)): before it, a direct Tailscale path (not DERP); after it, if it passed its thresholds, zero `dropped_iterations` and at least 95% of the planned requests. A failing run gets `results/<step>/<run-id>.invalid` and the script exits 2.

`--dry-run` prints the migration plan without changing anything.

The overnight run is `loadtest/run-ablation.sh [--from STEP] [--to STEP] [--preset P] [--ladder ...] [--duration D] [--dry-run]`. It runs `run-step.sh` for every step from A0 to A13 in order and keeps the Mac awake with `caffeinate`. A failed or invalid step is recorded and the run moves on to the next step. At the end it writes `results/ablation-<UTC time>.csv` with one row per ladder run (status, validity, requests, RPS, client p95, error rate) and exits 1 if any step failed. `loadtest/k6/smoke.js` is a low-rate preset that checks this pipeline before real presets exist: `loadtest/run-step.sh A0 --preset smoke --ladder 10,20 --duration 30s`.

### Azure account: Aidan

Aidan owns the Azure subscription that pays for Host A: an Azure free trial with the spending limit on, so Azure stops resources instead of charging the card ([ADR-0019](../adr/0019-host-a-azure-d4as-v5.md)). Never click **Upgrade** or remove the spending limit.

| # | Task | Notes |
| --- | --- | --- |
| 1 | `az login` and select the trial subscription. | If `az` hangs, IPv6 on the network is broken: `sudo networksetup -setv6off Wi-Fi` until done, then `-setv6automatic` |
| 2 | Check quota: `Standard DASv5 Family vCPUs` and `Total Regional vCPUs` in East Asia are at least 4. | Below 4: use `Standard_D2as_v5` and record an ADR |
| 3 | Watch the budget emails (25%, 50%, 75%, forecast 100%). | Team chat if spend runs ahead of about $6 a day |
| 4 | Saturday 19 Dec, after delivery: `terraform destroy` in `infra/azure/`, then confirm the `dbms-capstone` resource group is gone. | Stops all spend |

### Host A provisioning (`infra/azure/`)

Host A, its network, the Premium SSD v2 data disk, the budget and the spend cap are Terraform (`azurerm` 4.x), created once on Monday and destroyed on Saturday. State is local in `infra/azure/` and gitignored, because it holds the Tailscale key and the webhook URI.

1. Copy `terraform.tfvars.example` to `terraform.tfvars` (gitignored): subscription ID, your break-glass SSH public key, alert email.
2. Create a Tailscale auth key (single-use, expiring in 1 day): `export TF_VAR_tailscale_auth_key=tskey-auth-...`.
3. `terraform init && terraform plan`, check 16 resources and the VM size, then `terraform apply`.
4. Wait about 5 minutes for cloud-init, then `tailscale ping host-a` must show a direct connection.
5. `ssh azureuser@host-a` (Tailscale SSH, Aidan only), check `df -h /data` shows the 64 GiB disk, clone the repo to `/opt/dbms` with a read-only deploy key, and run `./infra/host-a/start.sh`.
6. Verify the disk with `fio` on `/data`: random 4k reads and writes should top out near 3,000 IOPS.

What Terraform creates:

| Resource | Details |
| --- | --- |
| VM `host-a` | `Standard_D4as_v5`, East Asia zone 1, Ubuntu 24.04, 64 GB Standard SSD OS disk; B-series sizes fail validation |
| Data disk | Premium SSD v2, 64 GiB, 3,000 IOPS, 125 MB/s, LUN 0, no host caching, mounted at `/data` |
| Network | VNet, NSG with no inbound TCP (only UDP 41641 for direct Tailscale paths), static public IP for outbound; optional `ssh_allowed_cidr` opens port 22 for break-glass |
| Budget | $40/month on the resource group; emails at 25/50/75% actual and 100% forecast |
| Spend cap | At 100% actual: action group → Automation webhook → `deallocate-host-a` runbook (managed identity, Virtual Machine Contributor on the group) |

`cloud-init.yaml.tftpl` waits for the data disk (Terraform attaches it after boot), formats and mounts it at `/data`, installs Docker, `fio` and Tailscale, and joins the tailnet as `host-a` with Tailscale SSH on. The tailnet is Aidan's single account: Aidan's laptop, Host A and the Raspberry Pi. Developers don't join it.

`infra/host-a/start.sh` (runs on the VM):

```bash
#!/usr/bin/env bash
set -euo pipefail
cd /opt/dbms
docker compose -f infra/host-a/docker-compose.sut.yml up -d
```

Deploying a change: `ssh azureuser@host-a 'cd /opt/dbms && git pull --ff-only && ./infra/host-a/start.sh'`.

## Tasks by phase

- [x] Mon 14 Dec: `terraform apply` for Host A; Host A compose stack and `postgresql.conf`; homelab Prometheus and Grafana (ADR-0020); fio on `/data`
- [ ] Tue 15 Dec: seed with Ethan unthrottled, run `seeder bloat`, record dead tuples and sizes (ADR-0022), then apply limits with `docker update`; k6 runner on the laptop
- [ ] Wed 16 Dec: run script, Grafana dashboard, first Mixed Traffic run on Mode 2
- [ ] Thu 17 Dec: gate runs with Daniel; start Host A with `vm-start.sh` (off by default, ADR-0024); start the overnight ablation run; `vm-stop.sh` when it finishes
- [ ] Fri 18 Dec: results table for every mode and step; ADR sweep with Jerico
- [ ] Sat 19 Dec: demo environment on standby; after delivery, `terraform destroy` in `infra/azure/` (account task 4)
- [ ] Ongoing: approve or reject ADRs the same day

## Risks and open questions

- Postgres has 2.5 vCPU, so the 1,000 RPS gate may not hold. If Mode 2's knee is lower, the 70% fallback in [Load targets](../00-high-level-spec.md#load-targets) applies.
- If the vCPU quota in East Asia is below 4, Host A drops to `Standard_D2as_v5` (2 vCPU, 8 GB): Postgres 1 vCPU, and the gate almost certainly falls back to 70% of the knee. Needs an ADR.
- The trial credit covers a few weeks of Host A. A forgotten `terraform destroy` keeps spending it after delivery; the budget cap deallocates the VM at $40.
- A Tailscale relay instead of a direct link adds latency to client-side p95. The gate uses server-side p95 for this reason.
- The Raspberry Pi may not reach 1,500 RPS. Check its CPU and k6 `dropped_iterations` on Wednesday's first run; if it falls short, move that preset to a teammate's laptop and record an ADR.
- The k6 runner and the frontend use the Tailscale name host-a. Prometheus (a k3s pod) uses host-a's Tailscale IP, so a rebuilt VM needs the scrape targets in platform-gitops updated.
