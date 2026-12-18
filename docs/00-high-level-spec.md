---
owner: Aidan
status: Accepted
spec_version: 2
last_updated: 2026-12-17
---

# Discord-Lite and Leaderboard DBMS Project: Spec v2

Dec 13, 2026 · @ymnwri

The project proves database engineering with an ablation study, not a single before/after jump. A self-hosted PostgreSQL container (4 vCPU, 512 MB) is the system under test, and the pass gate is 1,000 RPS of mixed traffic at under 200 ms server-side p95 and 400 ms p99.

## Document map

**This doc is a spec meant to be converted into Markdown files in the repo.** Each tab becomes one `.md` file. After conversion, the repo files are the source of truth, and changes go through pull requests.

The split keeps context small. A teammate, or an AI assistant helping them, loads `00-high-level-spec.md` plus one role file, not the whole spec.

| Tab | Repo file | Owner |
| --- | --- | --- |
| 00 High-level spec (this tab) | [`docs/00-high-level-spec.md`](00-high-level-spec.md) | Aidan |
| Infrastructure architecture | [`docs/architecture.md`](architecture.md): diagrams of hosts, Azure resources, network and the code-to-benchmark flow | Aidan |
| ADR log | [`docs/adr/README.md`](adr/README.md) + one `docs/adr/NNNN-title.md` per decision | Aidan approves, Jerico curates |
| Role specs | [`docs/roles/README.md`](roles/README.md) | Joshua |
| 01 Project lead | [`docs/roles/01-project-lead-joshua.md`](roles/01-project-lead-joshua.md) | Joshua |
| 02 System architecture and monitoring | [`docs/roles/02-system-architect-aidan.md`](roles/02-system-architect-aidan.md) | Aidan |
| 03 SQL architecture | [`docs/roles/03-sql-architect-jc.md`](roles/03-sql-architect-jc.md) | JC |
| 04 Data pipeline | [`docs/roles/04-data-pipeline-ethan.md`](roles/04-data-pipeline-ethan.md) | Ethan |
| 05 Messaging API | [`docs/roles/05-messaging-api-james-russel.md`](roles/05-messaging-api-james-russel.md) | James Russel |
| 06 Leaderboard API and QA | [`docs/roles/06-leaderboard-qa-daniel.md`](roles/06-leaderboard-qa-daniel.md) | Daniel |
| 07 Platform and security | [`docs/roles/07-platform-security-xian.md`](roles/07-platform-security-xian.md) | Xian |
| 08 Documentation and presentation | [`docs/roles/08-docs-presentation-jerico.md`](roles/08-docs-presentation-jerico.md) | Jerico |

Conversion rules:

1. One tab, one file. Headings, GFM tables and fenced code blocks with language tags carry over unchanged.
2. Each file starts with front matter: `owner`, `status`, `spec_version`, `last_updated`.
3. Role files link to this file's sections by heading anchor instead of copying them.
4. Any change that makes the build differ from a spec file needs an ADR (see [ADR process](#adr-process)).

Repository layout:

```text
infra/host-a/          docker-compose.sut.yml, postgres/, start.sh
infra/azure/           Terraform for Host A, budget and spend cap; cloud-init.yaml.tftpl
infra/host-b/          README: Prometheus and Grafana live in aidantiu/platform-gitops (ADR-0020)
api/                   Go API (all modes and ablation steps)
seeder/                Go data pipeline and seeder
db/                    0nf_slow.sql, 3nf_fast.sql, migrations/ablation/
loadtest/k6/           scenario scripts per preset
loadtest/runner/       Go webhook runner for Host B
web/                   React + Vite + Tailwind
results/               run summaries (JSON) and EXPLAIN plans
docs/                  00-high-level-spec.md, architecture.md, adr/, roles/
```

## Team and roles

Eight people each own one slice of the system, and each slice has a low-level role file. Aidan owns this high-level spec and its architecture.

| Person | Role | Owns |
| --- | --- | --- |
| Joshua | Project lead, manager, fullstack | Plan and milestones, scope calls, API contract coordination, React frontend (`/app`, `/admin`), integration and demo build |
| Aidan | System architect, monitoring | This spec, Host A and Host B infrastructure, Prometheus and Grafana, k6 runner, benchmark harness and ablation run script |
| JC | SQL architecture | Both schemas, indexes, partitioning, rank queries and buckets, ablation migrations, `postgresql.conf` (with Aidan), `/explain` query set |
| Ethan | Developer | Data pipeline: League of Legends data import, Elo replay, synthetic expansion, Go seeder, Redis bootstrap |
| James Russel | Developer | Messaging API: channel pages, history, send message with micro-batching, search, `singleflight` and page cache |
| Daniel | Developer, QA engineer | Leaderboard API: match ingestion, rank service (SQL and Redis), outbox and reconciler. QA: test strategy, k6 scenarios, gate report |
| Xian | Developer, security engineer | Platform: middleware, identity, Snowflake IDs, `/explain` sandbox, webhook signing, secrets, CI security scans, threat model |
| Jerico | Documentation and presentation lead | Markdown conversion, ADR log curation, progress notes, final report, presentation deck, demo script |

### Who approves what

| Change area | Approver | Also review |
| --- | --- | --- |
| Architecture, infrastructure, targets | Aidan | Joshua |
| Schema, indexes, SQL | JC | Aidan |
| Scope, timeline, priorities | Joshua | Aidan |
| Auth, secrets, anything exposed to the network | Xian | Aidan |
| Data sources and licensing | Ethan | Xian, Jerico |
| Docs structure and conversion | Jerico | Joshua |

## Architecture-first gate

> **Hard gate rule: architect first, then build low-level application code.** No one writes application code until the architecture it depends on is written down and approved. There are no exceptions; a pull request that skips the gate is not merged.

Before any application code (`api/`, `seeder/`, `web/`, `loadtest/runner/`, SQL in `db/`) for a component is merged, all of the following must exist and be approved:

1. **High-level architecture:** the component's place in this spec (hosts, containers, data flow, modes) is described, and any difference from the spec has an ADR.
2. **Interfaces:** the API contract, schema, or message format the code implements is written in the repo, and the roles that consume it have reviewed it.
3. **Low-level design:** the owner's role file has a filled-in Low-level design section for the component.
4. **Approval:** the approver for that change area signs off (see [Who approves what](#who-approves-what)). Aidan approves the architecture itself.

Reviewers check the gate on every pull request that adds application code: it must link the architecture, interface and design documents it builds on. Spikes and throwaway experiments stay on branches and are never merged. Mocks used by the frontend are built from the approved API contract only. See [ADR-0018](adr/0018-architecture-first-gate.md).

> Drift: [ADR-0028](adr/0028-frontend-draft-branch-exception.md) (frontend-only branch exception and Aidan's explicit owner waiver for PR #44; new components, including the operator gateway, remain gated)

## Key decisions

| Topic | Decision | What it forces |
| --- | --- | --- |
| Build order | Architecture first, hard gate | No low-level application code merges before its architecture, interfaces and low-level design are approved. See [Architecture-first gate](#architecture-first-gate) ([ADR-0018](adr/0018-architecture-first-gate.md)). |
| MMR scope | Per server | `player_ratings(server_id, user_id, mmr)`. The chat badge shows server rank. |
| Rank freshness | Exact | A rank reflects every committed match at read time. No snapshots or periodic refreshes. |
| Load gate | 1,000 RPS mixed traffic, server-side p95 < 200 ms and p99 < 400 ms, errors < 1% | VU counts are replaced by arrival rates. See [Load targets](#load-targets), [ADR-0025](adr/0025-realistic-latency-targets.md) and [ADR-0030](adr/0030-slo-p95-200-p99-400.md). |
| Method | Ablation ladder A0 to A13 | One change per step, each benchmarked on its own. |
| CPU limiting | Docker CPU quota, no core pinning | Postgres gets 4 vCPU of quota. Throttling is measured and reported. |
| Baseline name | Denormalized baseline | Replaces the term "0NF", which means non-atomic values and repeating groups. |
| Database host | Self-hosted container is the system under test | The managed Postgres run is cut for the deadline ([ADR-0011](adr/README.md#index)). |
| Rank tie-break | Higher MMR first, then higher `user_id` | SQL and Redis `ZREVRANK` return the same number for the same player. |
| Deadline | Saturday 19 December 2026 | Reduced scope and a day-by-day plan. See [Scope and build sequence](#scope-and-build-sequence) ([ADR-0011](adr/README.md#index)). |
| Data sources | Oracle's Elixir and Leaguepedia only | No Riot API, so no API key and no ranked-ladder players ([ADR-0010](adr/README.md#index)). |
| Leaderboards | Server leaderboards only | No global rating or global leaderboard ([ADR-0013](adr/README.md#index)). |
| Host B | Raspberry Pi 4B, 4 GB | Memory budget per container, and a run is invalid if the Pi itself saturates ([ADR-0014](adr/README.md#index)). |
| Disk I/O | 3,000 IOPS and 125 MB/s, enforced by the Premium SSD v2 data disk | Host A's disk behaves like a common cloud SSD baseline ([ADR-0015](adr/README.md#index), [ADR-0019](adr/0019-host-a-azure-d4as-v5.md)). |
| Host A | Azure `Standard_D4as_v5` (4 vCPU, 16 GB) in East Asia (Hong Kong), on Aidan's Azure free-trial credit (spending limit on), provisioned with Terraform | About $31 to Saturday from the credit; $40 budget with alerts and an auto-deallocate cap. One API instance, no PgBouncer, A9 skipped, lighter load presets ([ADR-0019](adr/0019-host-a-azure-d4as-v5.md)). |

## ADR process

Any difference between a spec file and what is actually built needs an Architecture Decision Record (ADR), merged in the same pull request as the change. The full rules, template and index live in the [ADR log](adr/README.md).

- **Triggers:** a change to the schema, an endpoint contract, a target number, a technology, a data source, the scope, or an ablation step.
- **Marking drift:** the affected spec section gets a one-line note, `> Drift: ADR-0012 (one-line summary)`, so readers see the plan and the reality side by side.
- **Approval:** the approver for that change area signs off (see [Who approves what](#who-approves-what)).
- **History:** ADRs are never deleted. A reversed decision is marked `Superseded by ADR-XXXX`.

The decisions in this spec are recorded as [ADR-0001 to ADR-0018](adr/README.md#index).

## Infrastructure and database host

The system under test is a self-hosted PostgreSQL container on Host A with 4 vCPU of CPU quota and 512 MB of memory. Load generation and monitoring run on Host B, connected over Tailscale.

```mermaid
flowchart LR
  admin["Admin console (browser)"] -- "signed webhook" --> k6
  subgraph B["Host B: Raspberry Pi 4B"]
    k6["k6 runner"]
    prom["Prometheus"]
    graf["Grafana"]
    graf --> prom
  end
  B == "Tailscale" ==> A
  subgraph A["Host A: system under test"]
    api["go-api"]
    pg[("postgres")]
    redis[("redis")]
    pgexp["postgres_exporter"]
    cadv["cadvisor"]
    api --> pg
    api --> redis
    pgexp --> pg
  end
  k6 -- "load" --> api
  prom -- "scrape" --> api
  prom -- "scrape" --> pgexp
  prom -- "scrape" --> cadv
```

Aidan's laptop sends load to the Go API ([ADR-0021](adr/0021-k6-runs-on-aidans-laptop.md)), and Host B scrapes metrics from Host A. The admin console in the browser starts k6 runs through a signed webhook.

### Host A on Azure

Host A is one Azure VM in East Asia (Hong Kong), paid from the free-trial credit on Aidan's Azure account (spending limit on, so Azure stops resources instead of charging the card). Microsoft blocks `Standard_D4as_v5` in Southeast Asia for this subscription (`NotAvailableForSubscription`). Everything is created by Terraform in `infra/azure/` ([ADR-0019](adr/0019-host-a-azure-d4as-v5.md)). Aidan creates it on Monday, and it runs until Aidan deletes it after delivery on Saturday 19 December.

| Item | Value | Price (East Asia, pay-as-you-go) |
| --- | --- | --- |
| VM | `Standard_D4as_v5`: 4 vCPU, 16 GB, AMD, not burstable; availability zone 1 | $0.238 per hour |
| OS disk | 64 GB Standard SSD, Ubuntu Server 24.04 LTS (x64), user `azureuser` | About $1 for the week (estimate) |
| Data disk | Premium SSD v2, 64 GiB, 3,000 IOPS, 125 MB/s, mounted at `/data`, holds `pgdata` | About $1 for the week |
| Total, Monday to Saturday (about 120 h) | | **About $31** of the trial credit |

Host A is deallocated nightly from 02:00 to 09:00 Hong Kong time, except Thursday night for the ablation run ([ADR-0024](adr/0024-host-a-nightly-shutdown.md)).

Budget: $40 per month on the `dbms-capstone` resource group, with emails at 25%, 50% and 75% of actual spend and at 100% forecast. At 100% actual spend an Automation runbook deallocates Host A. Azure cost data lags by up to a day, so the cap can trip late; the subscription's spending limit is the hard backstop.

B-series sizes (such as `B2ms`) are not allowed: they are burstable, drop to a fraction of a core once their CPU credits run out, and would turn long benchmark runs into a measure of Azure's throttling.

> **Delete Host A right after delivery on Saturday.** Aidan runs `terraform destroy` in `infra/azure/`, which removes the VM, both disks, the public IP, the budget and the cap. A stopped but not deallocated VM still bills.

Working rules:

1. Deploy by pulling, never by editing on the VM: `ssh azureuser@host-a 'cd /opt/dbms && git pull --ff-only && ./infra/host-a/start.sh'`.
2. Restart containers, not the VM, when something hangs.
3. Only Aidan has a shell on Host A. The tailnet is Aidan's single Tailscale account and holds three machines: Aidan's laptop, Host A and the Raspberry Pi. Aidan's SSH key is the only key on the VM, for break-glass use. App secrets go in a gitignored `.env`, never SSH keys.

### Developer workflow

Developers never connect to Host A and don't join the tailnet.

1. Install Docker and Git, clone the repo, and read this spec plus your file in `docs/roles/`.
2. Run the same `infra/host-a/docker-compose.sut.yml` on your laptop with a small seed, using a local `.env` copied from `.env.example`.
3. Open a pull request. CI runs, and the owner in "Who approves what" reviews it. Low-level code needs its approved design first ([ADR-0018](adr/0018-architecture-first-gate.md)).
4. After merge, Aidan deploys to Host A and runs the benchmarks. Results land in `results/`; Aidan shares Grafana on screen when needed.

### Secrets

Developers need no real secrets: every laptop runs its own Postgres and Redis with the throwaway defaults in `.env.example`, copied to a gitignored `.env` unchanged.

| Secret | Lives in | Who needs it |
| --- | --- | --- |
| Host A Postgres password | `/opt/dbms/infra/host-a/.env` on the VM, random | Aidan |
| k6 runner HMAC key (`K6_RUNNER_HMAC_KEY`) | Aidan's laptop `.env`, made with `openssl rand -hex 32` | Aidan |
| Grafana login | Homelab | Aidan |
| CI secrets, if any | GitHub repository secrets | CI only |

1. Every variable is listed in a committed `.env.example` with a safe local default. Real values never enter git, chat, Drive or screenshots.
2. Aidan keeps the real values in a password manager. If someone needs one, send it as a one-view link that expires within a day (Bitwarden Send).
3. Leaked or shared by mistake: rotate it, update the host's `.env`, restart the affected containers.

### Branching

One protected `main`, short-lived branches, no `dev` branch.

| Branch or tag | Rule |
| --- | --- |
| `main` | Protected: pull request required, 1 approval, CI (`lint`, `links`) must pass, no force-push or deletion. Squash-merge only |
| `feat/<role>-<thing>` | Branch from `main`, live under a day, one change, e.g. `feat/daniel-rank-query` |
| `docs/<thing>`, `fix/<thing>` | Same rules as `feat/` |
| `bench/<step>` tags | Aidan tags the exact commit each benchmark ran on, e.g. `bench/A7` |
| `freeze` | Cut from `main` on Thursday 17 December for the final runs and demo; fixes only, merged back to `main` |

Aidan, as repository admin, can override protection for an emergency fix and records why in the pull request.

### Host A container limits

| Container | CPU (vCPU quota) | Memory | Notes |
| --- | --- | --- | --- |
| `postgres` | 2.5 | 512 MB | Data set is several GB, far larger than memory, so reads hit disk. Data on the 3,000 IOPS Premium SSD v2 disk. |
| `go-api` | 1 | 256 MB | One instance |
| `redis` | 0.25 | 128 MB | `maxmemory 96mb`, `noeviction` |
| `postgres_exporter` | 0.2 | 64 MB | Scraped every 10 s ([ADR-0023](adr/0023-postgres-exporter-cpu.md)) |
| `cadvisor` | 0.15 | 128 MB | Reports CPU-quota throttling per container |

The quotas add up to 4.1 vCPU on the VM's 4 (the exporter's extra 0.1 is accepted, [ADR-0023](adr/0023-postgres-exporter-cpu.md)), and about 1.1 GB of the 16 GB. PgBouncer and the second API instance are dropped, so ablation step A9 is skipped ([ADR-0019](adr/0019-host-a-azure-d4as-v5.md)).

Docker enforces a CPU quota in 100 ms windows, and a container that uses up its share waits for the next window. 512 MB keeps memory as the bottleneck. Throttled periods are reported for every run, and Mode 1 is expected to hit them.

### postgresql.conf for 512 MB

```ini
shared_buffers = 128MB
effective_cache_size = 256MB
work_mem = 4MB
maintenance_work_mem = 64MB   # 256MB while seeding
max_connections = 100
random_page_cost = 1.1
shared_preload_libraries = 'pg_stat_statements'
track_io_timing = on
```

### Disk limits

Postgres data lives on a Premium SSD v2 data disk provisioned at 3,000 IOPS and 125 MB/s, matching a common cloud SSD baseline. The disk itself enforces the limit, so no Docker `blkio_config` is needed. The VM's own disk cap (6,400 IOPS, 144 MB/s uncached for `D4as_v5`) sits above it.

```yaml
postgres:
  volumes:
    - /data/pgdata:/var/lib/postgresql/data
```

`/data` is the data disk, formatted and mounted by `infra/azure/cloud-init.yaml.tftpl`. Aidan checks with `fio` on Monday that `/data` tops out at about 3,000 IOPS.

### Host B: Raspberry Pi 4B (4 GB)

Host B is Aidan's homelab Pi (Debian 13 arm64, k3s). Monitoring reuses its existing kube-prometheus-stack, managed by Argo CD from `aidantiu/platform-gitops` ([ADR-0020](adr/0020-host-b-homelab-monitoring.md)). For the benchmark week every other homelab workload is scaled to zero.

| Component | Memory | Notes |
| --- | --- | --- |
| Prometheus (k3s) | 400 MiB limit | Jobs `dbms-api`, `dbms-postgres`, `dbms-cadvisor` at host-a's Tailscale address; 7-day retention on the SD card |
| Grafana (k3s) | 320 MiB limit | NodePort 30300 over Tailscale; dashboard "DBMS / Host A" provisioned from a ConfigMap |
| node-exporter (k3s) | small | The Pi's own CPU, memory and network |
| k6 runner | — | Runs on Aidan's laptop, not the Pi ([ADR-0021](adr/0021-k6-runs-on-aidans-laptop.md)) |

- Stopped for the week with the platform-gitops helpers: Argo CD, Argo Rollouts, Kyverno, Loki, Fluent Bit, Alertmanager, kube-state-metrics, the Prometheus operator, cloudflared, loadgen, podinfo and the incident agent. `scripts/homelab.sh start` in platform-gitops restores them on Saturday.
- The Pi is on Wi-Fi with an SD card, so the Pi's network throughput and CPU are recorded with every run to prove they were not the limit.
- A run is invalid if the Pi's CPU passes 80% or k6 reports any `dropped_iterations`. Either means the load generator, not Host A, was the limit.
- Load, scrapes and the admin webhook reach Host A over Tailscale at `host-a`, from Manila to Hong Kong. Client-side p95 includes that round trip, which is why the gate uses server-side p95. API responses are gzip-compressed, and the Pi records its network throughput, to prove the home connection was not the limit.
- If the Pi can't drive a preset (most likely the 1,500 RPS Thundering Herd), run k6 for that preset from a teammate's laptop on the same LAN, and record it in an ADR.

### Managed Postgres

Managed Postgres is an optional extra run, not the main system under test, for four reasons:

- **Neon cannot pair several cores with 512 MB.** RAM is fixed at 4 GB per vCPU, and the smallest compute is 0.25 vCPU with 1 GB.
- **Supabase's 512 MB tier cannot hold the data.** Nano offers up to 0.5 GB with a shared CPU and recommends databases up to 500 MB; this data set is several GB. Sizes up to Medium use shared CPU that bursts and then drops back to baseline, so repeated runs vary.
- **Less control.** Neither service lets you set `shared_buffers`, restart freely to reset caches, or read container throttling metrics. Neon also separates storage from compute, which is a different I/O model.
- **Network in every request.** Each query travels from Host A to the provider's region, and that round trip lands in every request's latency.

The managed run is cut for the 19 December deadline ([ADR-0011](adr/README.md#index)). If it is revived later, the Go API runs on a VPS in the same region as the database. Use a fixed compute size, with scale-to-zero and autoscaling off during runs, and report the results as a separate comparison.

## Load targets

Modes 2 and 3 must hold 1,000 RPS of mixed traffic for 5 minutes with server-side p95 under 200 ms, p99 under 400 ms and errors under 1% ([ADR-0030](adr/0030-slo-p95-200-p99-400.md), amending [ADR-0025](adr/0025-realistic-latency-targets.md)). Server-side p95 under 100 ms is reported as a stretch result. Client-side latency is reported next to it: the laptop-to-Host A round trip alone is about 38 ms.

Estimated capacity on Host A, to be replaced by measured knees (not measured yet): Mode 1 30 to 150 RPS, Mode 2 800 to 1,500 RPS, Mode 3 1,500 to 3,000 RPS.

A run counts only if the load generator was not the limit: on a run that passed its thresholds, k6 dropped no iterations and sent at least 95% of the planned requests, over a direct Tailscale path. `loadtest/run-step.sh` checks this and marks failing runs invalid.

The number comes from Little's law: 500 concurrent users each making a request every 0.5 s gives about 1,000 RPS. Real chat users act every 5 to 10 s (50 to 100 RPS for 500 users), so the gate is about 10 times a realistic peak.

All load uses k6 arrival-rate executors (`constant-arrival-rate`, `ramping-arrival-rate`), so a slow server cannot quietly lower the request rate.

### Mixed Traffic preset

| Operation | Share | RPS at gate |
| --- | --- | --- |
| Load channel page (50 messages + rank badges) | 55% | 550 |
| Scroll history (keyset cursor) | 15% | 150 |
| Send message | 15% | 150 |
| Server leaderboard, top 100 | 8% | 80 |
| Guild search | 4% | 40 |
| Match result | 3% | 30 |

### Other presets

| Preset | Load | Target |
| --- | --- | --- |
| Chat Flood | 1,000 RPS send message | p95 < 200 ms, p99 < 400 ms, every acknowledged write committed |
| Hot Channel Thundering Herd | 1,500 RPS reads of one channel's latest page | Mode 3 p95 < 200 ms, p99 < 400 ms; Mode 2 reported |
| Match Burst | 200 matches/s, 10 players each, Zipf-skewed servers | p95 < 250 ms, zero deadlocks |

### Mode 1 and the curves

Mode 1 runs an arrival-rate ladder of 25, 50, 100, 200 and 400 RPS. It stops when errors pass 5% or p95 passes 10 s. Mode 1 passes its gate if p95 exceeds 2,000 ms at 200 RPS or less.

Every mode and ablation step runs the same ladder up to 1,500 RPS. The report shows latency against throughput and marks each knee.

If Mode 2's knee lands below 1,000 RPS, the gate becomes 70% of the measured knee, and the report states this.

## Schema and exact rank

MMR is stored per server in `player_ratings`, which is valid 3NF because the rating depends on the whole key `(server_id, user_id)`. Rank is `1 + the number of players in the same server who are ahead`. "Ahead" means higher MMR, with higher `user_id` winning ties.

### 3NF tables

| Table | Key | Notes |
| --- | --- | --- |
| `users` | `id` | Snowflake ID, username |
| `servers` | `id` | Name |
| `server_members` | `(server_id, user_id)` | Joined at |
| `channels` | `id` | `server_id`, name, category |
| `messages` | `(channel_id, id)` | Hash-partitioned on `channel_id`, 16 partitions. Generated `content_tsv` column. |
| `reactions` | `(channel_id, message_id, user_id, emoji)` | Needed for emoji reactions in the UI |
| `matches` | `id` | `server_id`, unique `idempotency_key`, created at |
| `match_players` | `(match_id, user_id)` | Team, MMR before and after |
| `player_ratings` | `(server_id, user_id)` | MMR. Foreign key to `server_members`. |
| `outbox` | `id` | Rating changes waiting to reach Redis (Mode 3) |

Rank index: `CREATE INDEX ON player_ratings (server_id, mmr, user_id)`. One B-tree serves both directions and covers the rank count, so the count can run as an index-only scan.

Guild search has a 3NF tension: `messages` has no `server_id`, so search joins through `channels`. Ablation step A8b denormalizes `server_id` into `messages` and measures what that buys.

### Rank query, one per page

All 50 authors on a channel page belong to the same server, so one query ranks them all. It makes one index-only pass over that server's ratings, and its cost is the server's size, not 50 times anything.

```sql
SELECT user_id, mmr, rank
FROM (
  SELECT user_id, mmr,
         row_number() OVER (ORDER BY mmr DESC, user_id DESC) AS rank
  FROM player_ratings
  WHERE server_id = $1
) ranked
WHERE user_id = ANY($2);
```

A single player's rank uses a range count instead: `SELECT 1 + count(*) FROM player_ratings WHERE server_id = $1 AND (mmr, user_id) > ($2, $3)`.

### Large servers: rank buckets (step A11)

The pass grows with server size. If the largest servers break the gate, `rating_buckets(server_id, bucket, players)` stores how many players sit in each 25-MMR band. It is updated in the same transaction as the rating change, so it stays exact.

Rank then becomes the players in higher buckets, plus those ahead inside the player's own bucket, plus 1. That costs about 200 bucket rows plus one bucket's members. Bucket rows get row-lock contention under Match Burst, so measure it there.

### Visibility map

Every MMR change touches an indexed column, so updates are never HOT and leave dead index entries behind. Index-only scans also stop working on pages that changed since the last vacuum.

`player_ratings` therefore gets `autovacuum_vacuum_scale_factor = 0.01` and `autovacuum_vacuum_cost_limit = 1000`. The benchmark reports heap fetches from `EXPLAIN (ANALYZE, BUFFERS)`.

### Leaderboard data: real League of Legends results

Leaderboards are built from real professional League of Legends match results, and every rating comes from replaying those results. Chat messages stay synthetic, because no real chat data exists to use.

| Source | What we take | Terms and limits |
| --- | --- | --- |
| [Oracle's Elixir downloads](https://oracleselixir.com/tools/downloads) | Pro match CSVs: games, teams, players, results, dates | Free for non-commercial use. Credit the site. |
| [Leaguepedia Cargo API](https://lol.fandom.com/wiki/Help:Leaguepedia_API) | Tournaments, leagues, team rosters, player metadata | CC BY-SA: credit Leaguepedia. Rate-limited, so pull once and cache. |

#### How real data maps to the app

| App concept | Real-data meaning |
| --- | --- |
| Server (guild) | A league or international event, such as LCK, LPL, LEC, LTA, MSI and Worlds, plus synthetic community servers |
| User | Pro players under their public handles, plus synthetic community members |
| Match | A real pro game with its 10 players, which also posts a summary embed into `#match-results` |
| MMR | Per-server Elo, replayed in date order: start 1,500, K = 32, team-average Elo (proposed; Ethan finalizes) |

#### Volume gap and synthetic expansion

Real pro data is far smaller than 100,000 users and 500,000 matches. Ethan measures the real counts first and records them in his role file.

The remainder is generated: community players and matches drawn from the real distributions (game length, result streaks, rating spread). Every generated row carries `is_synthetic = true`, and each benchmark reports the real-to-synthetic split.

#### Data rules

- Only Oracle's Elixir and Leaguepedia are used. There is no Riot API, so no API key and no ranked-ladder players.
- Pro players appear under their public handles, as listed on Leaguepedia.
- The app footer and the final report credit Oracle's Elixir (non-commercial use) and Leaguepedia (CC BY-SA).
- No Riot logos or game art. Champion and team names appear as text only.

#### Seed volumes

| Entity | Count | Real or synthetic |
| --- | --- | --- |
| Servers | 1,000 | Real leagues and events, rest synthetic communities; membership sizes Zipf-skewed, largest about 25,000 |
| Users | 100,000 | Real pro players, rest synthetic |
| Memberships | about 800,000 | About 8 servers per user |
| Matches | 500,000 | All real pro games, rest synthetic from real distributions |
| Channels | about 10,000 | Synthetic, with Zipf-skewed activity |
| Messages | 4,000,000 | Synthetic. Words drawn Zipf from a 50,000-word vocabulary that includes real champion and team names. Snowflake timestamps follow the real match dates. |

## Ablation ladder

> Drift: [ADR-0029](adr/0029-sql-delivery-and-reproducible-ablation.md) (staged schema, query registry, ID-based raw indexes, bucket locking and whole-cluster baseline resets; local fixture evidence is not a measured gate)

Each step adds exactly one change to the step before it, and each step runs the same load ladder. Steps A0 to A5 keep the denormalized tables. A6 onward use the 3NF schema.

| Step | Change added | What it isolates | Hypothesis |
| --- | --- | --- | --- |
| A0 | Denormalized baseline: no indexes, OFFSET, N+1 rank, `LIKE`, new connection per request, autocommit inserts | Starting point (Mode 1) | Knee below 200 RPS |
| A1 | `pgxpool` connection pool | Connection setup cost | Large gain on short queries; none on scans |
| A1b | `VACUUM FULL` of the bloated `*_raw` tables, autovacuum back on | Table and index bloat | Scans read fewer pages; gain grows with dead-tuple share ([ADR-0022](adr/0022-seeded-bloat-for-mode-1.md)) |
| A2 | B-tree indexes on the denormalized tables | Indexing without normalization | The biggest single read gain |
| A3 | Keyset pagination | OFFSET cost | Deep history goes from linear to constant |
| A4 | One window query for page ranks instead of N+1 | Query shape | Page-load latency drops about 50 times |
| A5 | `pg_trgm` GIN index for `LIKE` | A fair index for substring search | Search becomes index-driven, same results |
| A6 | 3NF schema with covering indexes | Normalization itself | Small read change; less write amplification and denser cache |
| A7 | `tsvector` + GIN full-text search | Word search versus substring search | Faster; results differ, so the report notes it |
| A8 | Hash partitioning of `messages` | Partition pruning | Near neutral at 4M rows |
| A8b | `server_id` denormalized into `messages` | Price of strict 3NF for guild search | Faster search, one documented 3NF exception |
| A9 | PgBouncer in front of 2 API instances | Pooling beyond `pgxpool` | Skipped: Host A has one API instance ([ADR-0019](adr/0019-host-a-azure-d4as-v5.md)) |
| A10 | Micro-batched `COPY` writes every 15 ms | Write path | Higher write throughput, up to 15 ms added latency |
| A11 | Rank buckets | Rank cost in large servers | Flat rank cost at any server size (Mode 2) |
| A12 | Redis per-server sorted sets for ranks | Moving ranks out of Postgres | Rank badges under 2 ms |
| A13 | `singleflight` + 250 ms latest-page cache | Hot-channel request merging | Herd preset passes (Mode 3) |

Mode 1 is A0, Mode 2 is A11, and Mode 3 is A13. The `X-DB-Mode` header also takes a step ID, such as `X-DB-Mode: A4`, so any step can be demoed live.

Indexes for one step slow writes and take cache from every other step. Measured ablation runs therefore go through a script: create or drop that step's indexes, `VACUUM (ANALYZE)`, restart Postgres, warm up, run. The live demo keeps only the index set for Modes 1 to 3.

## Execution modes

All three modes serve the same endpoints, and switching is per request through `X-DB-Mode` or a global toggle. Each response carries a `Server-Timing` header (`db`, `redis`, `queue`, `total`). `X-Query-Time-Ms` stays as the summed database time.

### Mode 1: denormalized baseline (A0)

- Tables `messages_raw`, `matches_raw` and `player_stats_raw` repeat usernames, server names and channel names as text, and hold raw JSON. There are no secondary indexes.
- Rank badges run one `RANK() OVER (ORDER BY mmr DESC)` subquery per author over `player_stats_raw`, filtered by server name.
- Pagination is `LIMIT 50 OFFSET N`, search is `LIKE '%kw%'`, and each request opens its own connection and inserts one row with autocommit.
- A semaphore caps Mode 1 at 40 concurrent connections, and waiting time counts as latency. Without it, connection storms and disk-spilling sorts can get the 512 MB container killed for exceeding memory, which would stop Modes 2 and 3 mid-demo.

### Mode 2: tuned SQL (A11)

- 3NF schema, Snowflake keys, hash partitioning, covering indexes and keyset pagination.
- Rank badges come from one window query per page, with rank buckets for large servers.
- Full-text search uses `tsvector` and GIN.
- Writes go through `pgxpool` and the 15 ms micro-batched `COPY` worker (no PgBouncer, [ADR-0019](adr/0019-host-a-azure-d4as-v5.md)).

### Mode 3: hybrid (A13)

- Mode 2, plus one Redis sorted set per server: key `rank:{server_id}`, member = `user_id` zero-padded to 20 digits, score = MMR.
- `ZREVRANK` breaks equal scores by the larger member, and zero-padding makes that the larger `user_id`. That matches the SQL tie-break exactly, with no score encoding.
- A match transaction writes an `outbox` row. After commit, the API applies `ZADD` before it responds and then deletes the outbox row.
- A reconciler replays leftover outbox rows at startup and every second. Rank reads for a server with pending outbox rows fall back to SQL, so ranks stay exact.
- Every 60 s, a checker compares 1,000 random ranks between SQL and Redis and exports a mismatch counter.
- `singleflight` merges identical in-flight page reads, keyed by mode, channel and cursor. A 250 ms cache of each channel's latest page is cleared whenever that channel gets a new message.

## Benchmark methodology

Every measured point follows the same reset, warm-up and repeat procedure, so results don't depend on the order the runs happened in.

1. After seeding, run `VACUUM (ANALYZE)` on every table and a `CHECKPOINT`, then record table and index sizes.
2. Before each run, restart the Postgres container. This clears `shared_buffers` and the container's page cache.
3. Warm up for 60 s at 25% of the target rate, and discard those results.
4. Ramp to the target over 60 s, then hold: 5 minutes for gate runs of Modes 1 to 3, and 2 minutes per rate for ablation steps.
5. Repeat gate runs 3 times and report the median p95 and the spread. Ablation steps run once ([ADR-0012](adr/README.md#index)).
6. Save `EXPLAIN (ANALYZE, BUFFERS)` for every query at every step in the repo.

Each run records:

- p95 measured by k6 (client side) and by the Go API's histogram (server side)
- error rate and achieved RPS
- Postgres CPU and CPU-quota throttling (`container_cpu_cfs_throttled_periods_total` from cAdvisor)
- buffer cache hit ratio, temp file bytes, lock waits, deadlocks, autovacuum runs
- round-trip time from Host B to Host A, checked with `tailscale ping` to confirm a direct connection rather than a relay
- Raspberry Pi CPU and k6 `dropped_iterations`, to prove the load generator was not the limit
- disk IOPS and throughput of the Postgres container against its limits

The gate is judged on server-side p95, with client-side p95 reported next to it. Image tags for Postgres, Redis, k6 and the exporters are pinned to exact versions.

## Correctness and safety rules

These rules apply in every mode. Each one prevents a failure that a benchmark would otherwise report as speed.

| Area | Rule |
| --- | --- |
| Match ingestion | One transaction covers the match, its players' ratings, the rank buckets and the summary message. Rows are locked in ascending `user_id` order (`SELECT … FOR UPDATE ORDER BY user_id`) to prevent deadlocks. |
| Retries | `idempotency_key` is unique. A repeated key returns the original result. |
| Micro-batch writes | A request is acknowledged only after its batch commits. A batch flushes at 500 rows or 15 ms. A failed batch returns 503 to every request in it. |
| Snowflake IDs | Sent to the frontend as JSON strings, because JavaScript numbers lose precision above 2^53. Worker ID comes from the environment. Generation stops if the clock moves back more than 5 ms. |
| Read-your-writes | Sending a message clears that channel's cached latest page, so the sender sees their own message. |
| `/explain` | Only named queries from an allowlist, with bound parameters. Runs inside `BEGIN … ROLLBACK`, because `EXPLAIN ANALYZE` actually executes the query. `statement_timeout` is 30 s. |
| Host B load runner | Accepts only requests signed with a shared-secret HMAC header, from the tailnet. |
| Grafana embeds | `allow_embedding = true`, anonymous Viewer role limited to one org, read-only dashboards. |
| Identity | An `X-User-Id` header picks the acting user. Demo only, no real auth. |

## Scope and build sequence

The project is due Saturday 19 December 2026, five working days from Monday 14 December. To fit, the frontend is built in parallel against mocked endpoints from the API contract instead of waiting for the benchmark gate, and the scope is cut as below ([ADR-0011](adr/README.md#index)).

| Priority | Items |
| --- | --- |
| Must | Split infrastructure, both schemas, real-data seeder, Modes 1 and 2, ablation steps A0 to A11 with the run script, `Server-Timing`, `/explain`, minimal `/admin` (mode switch, load trigger, plan inspector), `/app` feed with rank badges and leaderboard drawer, report and deck |
| Should | Mode 3 (A12, A13); Jump to Oldest and guild search in `/app` |
| Cut | Emoji reactions, online presence, real-time delivery over SSE, embedded Grafana panels (linked instead), managed Postgres run |

### Day-by-day plan

| Day | Goal | Exit check (end of day) |
| --- | --- | --- |
| Mon 14 Dec | Infrastructure up; schemas drafted; raw data downloaded; API skeleton; API contract drafted; spec converted to Markdown | Both hosts run; Prometheus scrapes Host A; `3nf_fast.sql` loads |
| Tue 15 Dec | Full seed in both schemas; read endpoints for Modes 1 and 2; k6 runner | 5M rows loaded and vacuumed; channel page works in Modes 1 and 2 |
| Wed 16 Dec | All endpoints for A0 to A11; ablation migrations; k6 scenarios; Mode 3 starts | First Mixed Traffic run at 1,000 RPS on Mode 2 |
| Thu 17 Dec | Phase 4 gate; Mode 3 done; frontend wired to the real API; ablation runs start overnight | Gate result recorded; Redis rank mismatch counter at 0 |
| Fri 18 Dec | Feature freeze at 12:00; results, charts, report, deck; rehearsal 1 | Report draft complete; first rehearsal done |
| Sat 19 Dec | Rehearsal 2; documentation fixes only; deliver | Submitted |

Phases map onto days as follows: Phase 1 on Monday, Phase 2 Monday to Tuesday, Phase 3 Tuesday to Wednesday, Phase 4 on Thursday, Phase 5 Wednesday to Thursday, and Phase 6 Monday to Friday in parallel. Each person's daily tasks are in [01 Project lead (Joshua)](roles/01-project-lead-joshua.md).

The overnight ablation run takes about 6.5 hours: 16 steps, each with resets and a rate ladder at 2-minute holds. If the gate fails on Thursday, the 70% fallback in [Load targets](#load-targets) applies, and effort moves to the report rather than more tuning.

## Open items before Phase 1

- [ ] Tailscale: Host A joins once as host-a, so configs use that name; Host B's Tailscale IP to be added later
- [x] Host A: Azure `Standard_D4as_v5` in East Asia on Aidan's free-trial credit, created with Terraform on Monday 14 Dec ([ADR-0019](adr/0019-host-a-azure-d4as-v5.md))
- [x] Global leaderboard: dropped; server leaderboards only ([ADR-0013](adr/README.md#index))
- [x] Disk IOPS throttling on Postgres: yes, 3,000 IOPS and 125 MB/s on a Premium SSD v2 disk ([ADR-0015](adr/README.md#index), [ADR-0019](adr/0019-host-a-azure-d4as-v5.md))
- [x] PostgreSQL major version to pin
- [x] Team delivery package for 19 December: report, deck, live demo and fallback recording (selected by Joshua on 14 December). This is the team's plan, not confirmation of instructor requirements.

## Sources

- [Neon: compute sizes and autoscaling](https://neon.com/docs/guides/autoscaling-guide)
- [Neon: computes](https://neon.tech/docs/manage/endpoints)
- [Supabase: compute and disk](https://supabase.com/docs/guides/platform/compute-add-ons)
- [Supabase: pricing](https://supabase.com/pricing)
- [Oracle's Elixir: data downloads](https://oracleselixir.com/tools/downloads)
- [Leaguepedia API help](https://lol.fandom.com/wiki/Help:Leaguepedia_API)
- [Azure free account](https://azure.microsoft.com/en-us/pricing/purchase-options/azure-account)
- [Azure: Dasv5 sizes](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/dasv5-series)
- [Azure: Bv1 (burstable) sizes](https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/bv1-series)
- [Azure: managed disk types](https://learn.microsoft.com/en-us/azure/virtual-machines/disks-types)
- [Azure: deploy Premium SSD v2](https://learn.microsoft.com/en-us/azure/virtual-machines/disks-deploy-premium-v2)
- [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices)
- [GitHub: DigitalOcean leaving the Student Developer Pack](https://github.com/orgs/community/discussions/201240)
- [GitHub Student Developer Pack](https://education.github.com/pack)
