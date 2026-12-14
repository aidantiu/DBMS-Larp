---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Project overview

## What we are building

Discord-Lite and Leaderboard is a chat app where players also compete. People chat in channels that live inside servers. They play matches, and each match changes their rating (MMR) in that server. Every chat message shows a badge with the author's **rank among all members of the server**.

The product is a vehicle. The real deliverable is a performance study: we start with a deliberately slow PostgreSQL setup, improve it one change at a time, and measure each change. See [ADR-0006](../adr/0006-ablation-ladder.md).

## Why the database struggles

One channel page shows 50 messages. In the baseline, the API runs one query for the messages and then one rank query for each distinct author:

```text
1 message query + 50 rank queries = 51 queries per page open
550 page opens per second x 50 rank queries = 27,500 rank queries per second
```

On a 512 MB database that means queueing, late messages and timed-out sends. The fix is not one trick but a ladder of changes: pooling, indexes, keyset pagination, one window query for ranks, batching and caching.

## The four actions that matter

Four actions are 93% of planned traffic. Optimize these first.

| Action | Requests/s | Tables | What the database does |
| --- | --- | --- | --- |
| Open a channel | 550 | `messages`, `users`, `player_ratings` | Latest 50 messages plus each author's server rank |
| Load older messages | 150 | `messages`, `player_ratings` | Messages below the last ID of the previous page, plus ranks |
| Send a message | 150 | `messages` | Commit author, channel and text before replying |
| Open the leaderboard | 80 | `player_ratings`, `users` | Top 100 players of one server |

The other 70 requests per second are 40 guild searches and 30 match submissions.

## The numbers we must hit

| Target | Value |
| --- | --- |
| Load | 1,000 requests/s of mixed traffic for 5 minutes |
| Latency | Server-side p95 under 50 ms |
| Errors | Under 0.1% |
| Correctness | Message order and ranks are preserved. Every acknowledged send appears exactly once. |
| Baseline (Mode 1) | p95 above 2,000 ms at 200 RPS or less |

Load is generated at a fixed arrival rate, so a slow server cannot quietly lower the request rate. The reasoning is in [Load targets](../00-high-level-spec.md#load-targets).

## The three modes

All three modes serve the same endpoints. Pick one per request with the `X-DB-Mode` header. It also accepts a step ID such as `A4`.

| Mode | Ablation step | Reads | Writes |
| --- | --- | --- | --- |
| 1 Baseline | A0 | Denormalized tables, no indexes, `OFFSET`, one rank query per author, `LIKE` search | New connection and autocommit insert per message |
| 2 Tuned SQL | A11 | 3NF schema, keyset pagination, one window query for ranks, rank buckets, full-text search | `pgxpool`, micro-batched `COPY` every 15 ms or 500 rows |
| 3 Hybrid | A13 | Mode 2 plus Redis sorted sets for ranks and a 250 ms latest-page cache | Same as Mode 2, with an outbox so Redis catches up |

Details: [Execution modes](../00-high-level-spec.md#execution-modes) and [Ablation ladder](../00-high-level-spec.md#ablation-ladder).

## Rank rule

Rank is `1 + number of players in the same server who are ahead`. Ahead means higher MMR. On equal MMR, the **higher `user_id` wins**. SQL and Redis must return the same number for the same player ([ADR-0007](../adr/0007-rank-tie-break.md)).

| User ID | MMR | Rank |
| --- | --- | --- |
| 30 | 1,900 | 1 |
| 20 | 1,600 | 2 |
| 10 | 1,600 | 3 |
| 40 | 1,500 | 4 |

Ranks are exact at read time, with no snapshots ([ADR-0002](../adr/0002-exact-ranks.md)). MMR is stored per server, so a player has one rating per server ([ADR-0001](../adr/0001-mmr-per-server.md)).

## Data

- Leaderboards use **real pro League of Legends results** from Oracle's Elixir and Leaguepedia, replayed into per-server Elo ratings. No Riot API ([ADR-0010](../adr/0010-drop-riot-api.md)).
- Chat messages are **synthetic**.
- Real data is smaller than our target volume, so the rest is generated. Every generated row carries `is_synthetic = true`.
- Target volumes: 1,000 servers, 100,000 users, about 800,000 memberships, about 10,000 channels, 500,000 matches, 4,000,000 messages.
- Credit both sources in the app footer and the report. No Riot logos or game art.

## Where it runs

```text
Aidan's laptop  --HTTP-->  Host A (Azure VM)  <--scrape--  Host B (Raspberry Pi)
 k6 load runner             go-api, postgres,               Prometheus, Grafana
                            redis, exporters
```

- **Host A** is the system under test: one Azure `Standard_D4as_v5` VM. Postgres gets 2.5 vCPU and 512 MB, the Go API 1 vCPU and 256 MB.
- **Host B** is a Raspberry Pi running Prometheus and Grafana.
- **Load** comes from k6 on Aidan's laptop ([ADR-0021](../adr/0021-k6-runs-on-aidans-laptop.md)).
- **You** never connect to Host A or join the tailnet. You run the same compose file on your laptop with a small seed.

The full diagram is in [docs/architecture.md](../architecture.md).
