---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Project map

## Repository layout

Several folders are still empty (`.gitkeep` only). They are waiting for the architecture-first gate ([ADR-0018](../adr/0018-architecture-first-gate.md)).

| Path | Contents | Owner | State |
| --- | --- | --- | --- |
| `infra/host-a/` | `docker-compose.sut.yml`, `postgres/postgresql.conf`, `start.sh` | Aidan | Built |
| `infra/azure/` | Terraform for Host A, budget, nightly shutdown | Aidan | Built |
| `infra/host-b/` | Pointer to the homelab monitoring stack | Aidan | Built |
| `loadtest/runner/` | Go webhook runner that drives k6 | Aidan | Built |
| `loadtest/run-step.sh` | Runs one ablation step end to end | Aidan | Built |
| `loadtest/k6/` | k6 scenario scripts, one per preset | Daniel | Empty |
| `api/` | Go API, all modes and steps | James Russel, Daniel, Xian | Empty |
| `seeder/` | Go data pipeline and seeder | Ethan | Empty |
| `db/` | Schemas, `migrations/ablation/`, `queries/` | JC | Empty |
| `web/` | React, Vite and Tailwind client | Joshua | Empty |
| `results/` | Run summaries (JSON), Prometheus snapshots, EXPLAIN plans | Aidan | Disk benchmark only |
| `docs/` | Spec, architecture, ADRs, role files, onboarding | Jerico | Built |

## Who owns what

| Person | Role | Ask them about |
| --- | --- | --- |
| Joshua | Project lead, frontend | Scope, priorities, API contract, `/app` and `/admin` |
| Aidan | System architect, monitoring | Hosts, Docker limits, Grafana, benchmark runs, deployment, anything architectural |
| JC | SQL architect | Schemas, indexes, rank queries, migrations, `postgresql.conf` |
| Ethan | Data pipeline | League data import, Elo replay, synthetic data, seeder |
| James Russel | Messaging API | Channel pages, history, send path, search, page cache |
| Daniel | Leaderboard API and QA | Match ingestion, rank service, Redis, k6 scenarios, gate report |
| Xian | Platform and security | Middleware, IDs, `/explain` sandbox, webhook signing, secrets |
| Jerico | Docs and presentation | ADR log, progress notes, report, deck, demo script |

Each person's low-level plan is in [docs/roles/](../roles/README.md). Who approves which kind of change is in [Who approves what](../00-high-level-spec.md#who-approves-what).

## How the parts connect

```mermaid
flowchart LR
  web["web (React)"] -- "HTTP, X-DB-Mode" --> api["api (Go)"]
  k6["k6 on Aidan's laptop"] -- "load" --> api
  api --> pg[("PostgreSQL 17")]
  api --> redis[("Redis (Mode 3)")]
  seeder["seeder (Go)"] -- "bulk load" --> pg
  db["db/ schemas and migrations"] --> pg
  prom["Prometheus on Host B"] -- "scrape" --> api
  prom -- "scrape" --> pg
```

| Handoff | From, to | Written down in |
| --- | --- | --- |
| API contract | Joshua to James Russel, Daniel, Xian | `api/openapi.yaml` (phase 3) |
| Schemas and named queries | JC to API developers | `db/` and each role file |
| Seed volumes and `is_synthetic` rule | Ethan to JC | Ethan's role file |
| Benchmark results | Aidan to everyone | `results/` |

## The ablation ladder

Each step adds one change to the one before it. A0 to A5 use the denormalized tables. A6 onward use the 3NF schema.

| Step | Change |
| --- | --- |
| A0 | Baseline: no indexes, `OFFSET`, N+1 ranks, `LIKE`, connection per request (Mode 1) |
| A1 | `pgxpool` connection pool |
| A1b | `VACUUM FULL` of the bloated `*_raw` tables, autovacuum on |
| A2 | B-tree indexes on denormalized tables |
| A3 | Keyset pagination |
| A4 | One window query for all ranks on a page |
| A5 | `pg_trgm` GIN index for `LIKE` |
| A6 | 3NF schema with covering indexes |
| A7 | `tsvector` and GIN full-text search |
| A8 | Hash partitioning of `messages` (16 partitions) |
| A8b | `server_id` denormalized into `messages` |
| A9 | Skipped: one API instance only ([ADR-0019](../adr/0019-host-a-azure-d4as-v5.md)) |
| A10 | Micro-batched `COPY` writes every 15 ms |
| A11 | Rank buckets (Mode 2) |
| A12 | Redis sorted sets for ranks |
| A13 | `singleflight` and a 250 ms latest-page cache (Mode 3) |

Mode 3 is a Should, not a Must ([ADR-0011](../adr/0011-scope-cut-for-deadline.md)). Cut: emoji reactions, online presence, real-time delivery, embedded Grafana panels, the managed Postgres run.

## Correctness rules every developer must know

These prevent failures that a benchmark would report as speed.

| Area | Rule |
| --- | --- |
| Rank tie-break | Higher MMR first, then higher `user_id` |
| Match ingestion | One transaction covers the match, ratings, rank buckets and summary message. Lock rows in ascending `user_id` order to avoid deadlocks. |
| Retries | `idempotency_key` is unique. A repeated key returns the original result. |
| Batched writes | Acknowledge only after the batch commits. Flush at 500 rows or 15 ms. A failed batch returns 503 to every request in it. |
| Snowflake IDs | Send them to the frontend as JSON strings. JavaScript numbers lose precision above 2^53. |
| Read-your-writes | Sending a message clears that channel's cached latest page. |
| `/explain` | Allowlisted named queries only, bound parameters, inside `BEGIN ... ROLLBACK`, `statement_timeout` of 30 s. |
| Identity | An `X-User-Id` header picks the user. Demo only, no real auth. |

The full table is in [Correctness and safety rules](../00-high-level-spec.md#correctness-and-safety-rules).

## Glossary

| Term | Meaning |
| --- | --- |
| Ablation | Adding one change at a time and measuring each |
| SUT | System under test: Postgres on Host A |
| Knee | The request rate where latency starts to climb sharply |
| p95 | 95% of requests finish faster than this |
| RPS | Requests per second |
| MMR | Matchmaking rating, stored per server |
| Keyset pagination | "Rows before ID X" instead of `OFFSET N`; cost stays constant |
| Denormalized baseline | The slow starting schema (`*_raw` tables). We do not call it "0NF" ([ADR-0009](../adr/0009-denormalized-baseline-name.md)). |
| 3NF | Third normal form, the tuned schema |
| ADR | Architecture decision record, see [ADR log](../adr/README.md) |
| Gate | Either the load target, or the architecture-first rule, depending on context |
