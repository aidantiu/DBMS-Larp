---
owner: James Russel
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# 05 Messaging API: James Russel

Developer

## Mission

Build every chat endpoint in all three modes and every relevant ablation step, so the channel page, the busiest route, can meet the gate.

## Reads first

[Execution modes](../00-high-level-spec.md#execution-modes), [Ablation ladder](../00-high-level-spec.md#ablation-ladder), [Load targets](../00-high-level-spec.md#load-targets), and [Correctness and safety rules](../00-high-level-spec.md#correctness-and-safety-rules) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| Read endpoints (page, history, search) | 3 | Work for A0 to A11 and return the same messages in every mode |
| Send message with micro-batch writer | 3 | Chat Flood at 1,000 RPS: p95 < 100 ms, zero acknowledged writes lost |
| `singleflight` and latest-page cache | 5 | Thundering Herd preset (1,500 RPS) passes in Mode 3 |
| SSE channel stream (cut, ADR-0011) | 6 | New messages reach open clients |

## Interfaces

- **Needs:** named queries from JC; `RankService` from Daniel; middleware, identity and Snowflake IDs from Xian.
- **Provides:** messaging endpoints in `openapi.yaml`; route metrics for Aidan's dashboards.

## Low-level design

### Endpoints

| Method and path | Purpose |
| --- | --- |
| `GET /servers/{serverId}/channels` | Channel list by category |
| `GET /channels/{channelId}/messages?before={id}&limit=50` | Latest page or keyset history. Mode 1 uses `?page=N` with OFFSET instead. |
| `GET /channels/{channelId}/messages/oldest` | Oldest 50 (the Jump to Oldest button) |
| `POST /channels/{channelId}/messages` | Send a message |
| `GET /servers/{serverId}/search?q={text}&limit=25` | Guild search |
| `GET /channels/{channelId}/stream` (Could) | Server-sent events for new messages |

Each message in a response carries string IDs and its author's live rank:

```json
{ "id": "1789234567890123456", "content": "gg", "created_at": "2026-12-13T15:04:05Z",
  "author": { "id": "1789000000000000001", "name": "Faker", "rank": 14, "mmr": 1873 } }
```

### Page assembly

1. Fetch 50 messages with the step's query.
2. Collect distinct author IDs.
3. Call `RankService.RanksFor(ctx, serverID, authorIDs)` once (Daniel). In A0 it runs one rank query per author instead.
4. Merge and respond. Record `db` and `redis` times for `Server-Timing`.

### Micro-batch writer (A10 onward)

- One goroutine per API instance reads from a buffered channel of `{message, done chan error}`.
- It flushes when 500 rows are queued or 15 ms have passed since the first.
- Each flush is one transaction. The `message_batch_members` query keeps the rows whose channel exists and whose author is a member of its server, the same rule `message_insert` applies at A6. `pgx.CopyFrom` loads those rows into `messages`, then the transaction commits.
- Every request in a batch waits on its `done` channel. A rejected row (unknown channel or non-member author) gets `404` and nothing stored; the other rows commit. If the COPY itself fails, the writer retries the rows one by one, so one bad row cannot fail its neighbours. Only a database failure returns `503`.
- A request holds no pooled connection while it waits for its batch, because the writer needs one.
- Snowflake IDs are generated before queueing, so the response can return the ID right away after commit.
- Shutdown stops the HTTP server first, then flushes the queued rows before the pool closes.

### Hot channels (A13)

- `singleflight` key: `mode|channelId|generation|before|limit`. The shared fetch does not run on the first caller's context.
- Latest-page cache: 250 ms TTL per channel. Each channel has a generation counter in Redis that a committed write bumps, so every later read misses. Only A13 writes bump it.
- The cache holds messages without rank badges. Ranks are read on every request.
- Until Redis ranks exist (A12), Mode 3 messaging answers `503` like the leaderboard, rather than serving ranks from SQL.

## Tasks by phase

- [ ] Mon 14 Dec: endpoint handlers against JC's schema draft
- [ ] Tue 15 Dec: read endpoints for A0 to A6
- [ ] Wed 16 Dec: A7 to A11; send message with autocommit (A0) and micro-batch writer (A10); mode-equivalence test with Daniel
- [ ] Thu 17 Dec: `singleflight` and latest-page cache (Mode 3)
- [ ] Fri 18 Dec: fixes until the 12:00 freeze

## Risks and open questions

- Full-text search (A7) returns different results from `LIKE` (A0 to A5). Mode-equivalence tests skip search; the report explains why.
- Mode 1 OFFSET pages and keyset pages don't align. The frontend shows page numbers only in Mode 1.
