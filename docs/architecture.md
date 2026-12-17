---
owner: Aidan
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Infrastructure architecture

The single reference picture of where everything runs, how it connects, and how code reaches the benchmark host. Numbers and rules live in the [high-level spec](00-high-level-spec.md#infrastructure-and-database-host); this file shows how they fit together. Any change to a diagram here needs an ADR ([ADR process](00-high-level-spec.md#adr-process)).

## Full overview

Every component, its stack, and how it connects. Host B drives load and monitoring, Host A is the system under test, and everything on Azure is created by Terraform. Details follow in sections 1 to 5.

![Full high-level architecture: React app, Go API, PostgreSQL and Redis on Host A in Azure, k6, Prometheus and Grafana on a Raspberry Pi, Terraform, GitHub and CI](assets/high-level-architecture-light.svg)

## 1. System context

```mermaid
flowchart LR
  devs["Developers (laptops)<br/>local Docker stack"]
  gh["GitHub<br/>aidantiu/DBMS-Larp<br/>protected main + CI"]
  aidan["Aidan's laptop<br/>Terraform, deploys, demo browser"]
  subgraph tailnet["Tailnet: Aidan's single Tailscale account"]
    hostA["Host A<br/>Azure VM, East Asia<br/>system under test"]
    hostB["Host B<br/>Raspberry Pi 4B, Manila<br/>load + monitoring"]
    aidan
  end
  azure["Azure Resource Manager<br/>subscription: free trial, spending limit on"]
  devs -- "PRs" --> gh
  aidan -- "merge, tag bench/*" --> gh
  hostA -- "git pull (read-only deploy key)" --> gh
  aidan -- "terraform apply / destroy" --> azure
  azure -- "creates" --> hostA
  hostB -- "load, scrapes" --> hostA
  aidan -- "ssh, admin console" --> hostA
  aidan -- "Grafana" --> hostB
```

| Actor | Reaches | Never reaches |
| --- | --- | --- |
| Developers | GitHub only | Host A, Host B, the tailnet, Azure |
| Aidan | Everything | — |
| Host B | Host A ports 8080, 9187, 8088 over Tailscale | Postgres, Redis |
| Host A | GitHub (pull), Docker Hub, apt, Tailscale | Host B (it is only scraped) |

## 2. Azure deployment (`infra/azure/`)

Everything below is one Terraform root, created Monday 14 December and destroyed Saturday 19 December after delivery.

```mermaid
flowchart TB
  subgraph rg["Resource group dbms-capstone"]
    subgraph ea["East Asia (Hong Kong), zone 1"]
      vnet["VNet dbms-vnet 10.20.0.0/16<br/>subnet host-a 10.20.1.0/24"]
      nsg["NSG host-a-nsg<br/>inbound: UDP 41641 only"]
      pip["Static public IP host-a-ip<br/>outbound + direct Tailscale path"]
      nic["NIC host-a-nic"]
      vm["VM host-a<br/>Standard_D4as_v5: 4 vCPU, 16 GB<br/>Ubuntu 24.04"]
      os[("OS disk 64 GB<br/>Standard SSD")]
      pg[("Data disk host-a-pgdata 64 GiB<br/>Premium SSD v2: 3,000 IOPS, 125 MB/s<br/>mounted at /data")]
      vnet --- nsg
      nic --- vnet
      nic --- pip
      vm --- nic
      vm --- os
      vm --- pg
    end
    subgraph sea["Southeast Asia (Automation allowed region)"]
      aa["Automation account dbms-budget-cap<br/>runbook deallocate-host-a"]
    end
    budget["Budget dbms-capstone-budget<br/>$40 / month"]
    ag["Action group dbms-budget-cap"]
    budget -- "100% actual" --> ag
    ag -- "webhook" --> aa
    aa -- "Stop-AzVM (VM Contributor)" --> vm
  end
  email["tiuaidan5@gmail.com"]
  budget -- "25 / 50 / 75% actual, 100% forecast" --> email
```

Guardrails, from cheapest to strongest:

1. Budget emails at 25%, 50% and 75% of $40, plus a forecast warning.
2. Spend cap: at 100% actual, the runbook deallocates Host A. Cost data lags up to a day.
3. Subscription spending limit: Azure stops resources instead of charging the card. Never click **Upgrade**.
4. `terraform destroy` on Saturday removes every resource above.

## 3. Host A and Host B containers

```mermaid
flowchart LR
  subgraph B["Host B: Raspberry Pi 4B, 4 GB, k3s homelab (ADR-0020)"]
    prom["Prometheus (kube-prometheus-stack)"]
    graf["Grafana NodePort :30300"]
    nodeexp["node-exporter :9100"]
    graf --> prom
    prom --> nodeexp
  end
  subgraph A["Host A: Docker on host-a (4 vCPU quota total)"]
    api["go-api :8080<br/>1 vCPU, 256 MB"]
    pg[("postgres :5432<br/>2.5 vCPU, 512 MB<br/>/data/pgdata")]
    redis[("redis :6379<br/>0.25 vCPU, 128 MB")]
    pgexp["postgres_exporter :9187<br/>0.2 vCPU"]
    cadv["cadvisor :8088<br/>0.15 vCPU"]
    api --> pg
    api --> redis
    pgexp --> pg
  end
  subgraph L["Aidan's laptop (ADR-0021)"]
    k6["k6 runner :7070"]
  end
  k6 -- "HTTP load (Tailscale)" --> api
  prom -- "scrape 2 s" --> api
  prom -- "scrape 10 s" --> pgexp
  prom -- "scrape 5 s" --> cadv
```

Postgres and Redis bind to Host A only. The admin console starts runs on the k6 runner with an HMAC-signed webhook ([k6 runner API](roles/02-system-architect-aidan.md#k6-runner-api)).

## 4. Network and trust boundaries

| Boundary | Allowed | Enforced by |
| --- | --- | --- |
| Internet → Host A | UDP 41641 (Tailscale) only; no TCP | NSG `host-a-nsg` |
| Tailnet → Host A | 8080, 9187, 8088; SSH for Aidan | Tailscale (one account) |
| Host A internal | 5432, 6379 between containers only | Docker network, no published ports |
| Shell on Host A | Aidan: Tailscale SSH, plus one break-glass key | `ssh_public_keys` in Terraform |
| Secrets | `.env` per machine, Tailscale key and webhook URI in local Terraform state | `.gitignore` |

## 5. Code to benchmark

```mermaid
flowchart LR
  br["feat/&lt;role&gt;-&lt;thing&gt;<br/>branch from main"] --> pr["Pull request<br/>design linked (ADR-0018)"]
  pr --> ci["CI: lint, links"]
  ci --> review["1 approval<br/>(owner in Who approves what)"]
  review --> main["main (protected)<br/>squash merge"]
  main --> deploy["Aidan: ssh host-a<br/>git pull --ff-only; start.sh"]
  deploy --> tag["tag bench/&lt;step&gt;"]
  tag --> run["run-step.sh on Aidan's laptop<br/>k6 ladder x3"]
  run --> results["results/&lt;step&gt;/*.json<br/>EXPLAIN plans"]
  results --> main
```

Branch rules are in [Branching](00-high-level-spec.md#branching).

## 6. Lifecycle this week

| Day | Infrastructure state |
| --- | --- |
| Mon 14 Dec | Host A provisioned with Terraform; Tailscale up; `/data` mounted. Compose files and Pi setup |
| Tue 15 Dec | Seeder runs against Host A; dashboards provisioned |
| Wed 16 Dec | First Mixed Traffic run from Aidan's laptop; check laptop CPU and `dropped_iterations` |
| Thu 17 Dec | `freeze` branch cut; Host A started by hand (`vm-start.sh`, ADR-0024); overnight ablation runs (16 steps), then `vm-stop.sh` |
| Fri 18 Dec | Results table for every mode and step |
| Sat 19 Dec | Demo from Aidan's laptop; then `terraform destroy` |

## Open points

- The demo browser must be on the tailnet to reach `host-a`, so the demo runs from Aidan's laptop.
- The Raspberry Pi joins the tailnet under Aidan's account when it is set up; its Tailscale IP goes into [Open items](00-high-level-spec.md#open-items-before-phase-1).
