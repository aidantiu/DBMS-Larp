---
owner: Aidan
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Local setup

You run the same container as Host A on your laptop, with a small seed. You need no real secrets and no access to Host A ([Developer workflow](../00-high-level-spec.md#developer-workflow)).

## Prerequisites

| Tool | Needed for | Check |
| --- | --- | --- |
| Git | Everything | `git --version` |
| Docker with Compose v2 | Postgres and Redis | `docker compose version` |
| Go 1.27 or newer | `api/`, `seeder/` and `loadtest/runner/` | `go version` |
| Node.js (current LTS) and npm | `web/` only | `node --version` |
| `jq` and `openssl` | Load-test scripts, mostly Aidan and Daniel | `jq --version` |

Docker Desktop must be allowed at least **3 CPUs and 2 GB of memory** (Settings, Resources). The Postgres container asks for 2.5 CPUs and 512 MB, so a smaller VM will starve it and make your timings meaningless.

You do not need k6, Terraform, Tailscale or SSH access. Those are Aidan's.

## Steps

1. Clone the repo and enter the compose folder.

   ```sh
   git clone https://github.com/aidantiu/DBMS-Larp.git
   cd DBMS-Larp/infra/host-a
   ```

2. Create your env file. Keep the throwaway default password.

   ```sh
   cp .env.example .env
   ```

3. Open `.env` and switch the data directory to a local folder. On Host A it points at `/data/pgdata`, which does not exist on your laptop.

   ```sh
   PGDATA_HOST_DIR=./.pgdata
   ```

   `.env` and `.pgdata/` are gitignored. Never commit them.

4. Start Postgres. Start Redis too only if you work on Mode 3.

   ```sh
   docker compose -f docker-compose.sut.yml up -d postgres
   docker compose -f docker-compose.sut.yml up -d redis   # optional
   ```

   Do not start `cadvisor` on a laptop. It needs a privileged host mount and is only used on Host A. `postgres_exporter` is optional.

5. Wait for the healthcheck, then open a SQL shell. Postgres publishes no port, so you reach it through the container.

   ```sh
   docker compose -f docker-compose.sut.yml ps
   docker compose -f docker-compose.sut.yml exec postgres psql -U dbms -d dbms
   ```

6. Check the setup from inside `psql`.

   ```sql
   SELECT version();
   SHOW shared_buffers;
   SELECT extname FROM pg_extension;
   ```

   Expected: PostgreSQL 17.12, `shared_buffers` of `128MB`, and `pg_stat_statements` in the extension list.

## Loading data

The full seed (4 million messages) is produced by the Go seeder in `seeder/`, which Ethan is building. Until it lands, the workshop exercise script `DBMS-First-Query.sql` generates 400,000 messages and 200,000 ratings, which is enough for the [first exercise](05-first-exercise.md). It is shared by Aidan and is not in the repo yet.

## Everyday commands

Run these from `infra/host-a/`.

| Task | Command |
| --- | --- |
| Status | `docker compose -f docker-compose.sut.yml ps` |
| Logs | `docker compose -f docker-compose.sut.yml logs -f postgres` |
| SQL shell | `docker compose -f docker-compose.sut.yml exec postgres psql -U dbms -d dbms` |
| Stop, keep data | `docker compose -f docker-compose.sut.yml stop` |
| Reset to an empty database | `docker compose -f docker-compose.sut.yml down && rm -rf .pgdata` |

`01-extensions.sql` runs only on an empty data directory. If `pg_stat_statements` is missing, reset the database.

## Config you should not change casually

| File | What it sets |
| --- | --- |
| `infra/host-a/docker-compose.sut.yml` | CPU and memory limits per container, pinned image tags |
| `infra/host-a/postgres/postgresql.conf` | `shared_buffers = 128MB`, `work_mem = 4MB`, `random_page_cost = 1.1`, `pg_stat_statements`, `track_io_timing` |

JC and Aidan own these. The limits are part of the experiment, so changing them locally changes your numbers and they stop matching Host A. If you need a different value, open an ADR ([Working agreements](04-working-agreements.md#adrs)).

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| `POSTGRES_PASSWORD` error from compose | You skipped step 2. Run it in `infra/host-a/`. |
| Container exits, `Permission denied` on the data folder | Remove `.pgdata` and start again. |
| Postgres `OOMKilled` while loading data | Docker's VM memory is too small, or a query spilled badly. Raise Docker's memory or load in smaller batches. |
| Everything is slower than the numbers you were told | Laptop timings differ from Host A. Compare plans and buffer counts between your own runs, not absolute milliseconds. |
| Port 5432 refused from your host | Expected. Use `docker compose exec`. |
