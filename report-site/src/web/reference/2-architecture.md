---
id: architecture
title: Test architecture and method
lede: "The test used three machines: one to run the system, one to watch it and one to send load."
---

<figure>
  <img src="/architecture.svg" alt="Load generator sends requests to Host A, which runs the Go API and PostgreSQL; Host B scrapes metrics from Host A." />
  <figcaption>Figure 6. System architecture [<a href="#ref-9">9</a>].</figcaption>
</figure>

| | Host A: system under test | Host B: monitoring | Load generator |
| --- | --- | --- | --- |
| Hardware | Azure `Standard_D4as_v5` virtual machine: 4 vCPU, 16 GB of memory, Hong Kong region | Raspberry Pi 4B, 4 GB of memory | macOS laptop |
| Storage | Premium SSD v2 data disk, capped at 3,000 input/output operations per second (IOPS) and 125 MB/s | SD card | Local disk |
| Software | Docker: PostgreSQL 17, Go API, Redis, metric exporters | Prometheus and Grafana | k6 load-testing tool |

<p class="caption">Table 2. Machine specifications [<a href="#ref-1">1</a>].</p>

| Container on Host A | CPU quota (vCPU) | Memory |
| --- | ---: | ---: |
| PostgreSQL 17 | 2.5 | 512 MB |
| Go API, one instance | 1 | 256 MB |
| Redis | 0.25 | 128 MB |
| `postgres_exporter` | 0.2 | 64 MB |
| cAdvisor | 0.15 | 128 MB |

<p class="caption">Table 3. Container limits on Host A. They are caps, not reservations, and together with two smaller exporters they add up to more than the host's 4 vCPU [<a href="#ref-9">9</a>], [<a href="#ref-1">1</a>].</p>

We expected memory to be the bottleneck: the baseline message table alone is about 1.1 GB, more than twice PostgreSQL's 512 MB [[10]](#ref-10). PostgreSQL ran with `shared_buffers` at 128 MB, `work_mem` at 4 MB and `max_connections` at 100. Redis ran but was unused, because Mode 3 was not measured [[1]](#ref-1).

Load traveled from Manila to Hong Kong over a Tailscale network, over a direct, unrelayed connection with a ping time of about 25 ms [[3]](#ref-3).

Before each run, we restarted PostgreSQL to empty its buffer cache, warmed up for 60 seconds at a quarter of the target rate, then raised the load. Ablation steps ran a ladder of 100, 200, 400, 600, 800 and 1,000 requests per second for 2 minutes each. Gate runs, which decide pass or fail, held one rate for 5 minutes. k6 sent requests at a fixed arrival rate, so a slow server could not lower the load it received [[1]](#ref-1).

The benchmark database was synthetic, generated from a fixed seed: 100,000 users, 1,000 servers, 816,000 memberships, about 9,700 channels, 500,000 matches and 4 million messages [[3]](#ref-3). We also built an importer for real professional League of Legends results from Oracle's Elixir [[11]](#ref-11) and Leaguepedia [[12]](#ref-12). In a separate validation run, it loaded 8,619 games from 2024 [[7]](#ref-7). The ablation steps A0 to A11 used the synthetic data. Mode 2 was also rerun on a seed with 21,884 real games from 2024 to February 2026, with the rest generated to the same sizes [[13]](#ref-13).
