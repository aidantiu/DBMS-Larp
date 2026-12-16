---
owner: Xian
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# 07 Platform and security: Xian

Developer, security engineer

## Mission

Build the shared Go platform every endpoint runs on, and make sure nothing that's exposed for the demo can be used to break or read the system.

## Reads first

[Execution modes](../00-high-level-spec.md#execution-modes), [Correctness and safety rules](../00-high-level-spec.md#correctness-and-safety-rules), [Leaderboard data](../00-high-level-spec.md#leaderboard-data-real-league-of-legends-results) (data rules), and [Infrastructure and database host](../00-high-level-spec.md#infrastructure-and-database-host) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| API skeleton and middleware chain | 3 | Router, config, logging, metrics and middleware used by every endpoint |
| Snowflake ID package | 3 | Unique and time-ordered across both API instances under 10,000 IDs/s |
| `/explain` sandbox | 3 | Runs only allowlisted queries and leaves no data changed |
| Webhook signing (HMAC) | 3 | k6 runner rejects unsigned, altered and replayed requests |
| Secrets handling | 1 | No secret in the repo; `.env.example` lists every variable |
| CI security checks | 1 | Lint, `gosec`, `govulncheck`, `npm audit` and image scan run on every pull request |
| Threat model | 3 | Table below reviewed by Aidan |

## Interfaces

- **Needs:** named queries from JC (the allowlist); runner endpoints from Aidan.
- **Provides:** middleware, identity, Snowflake IDs and `Server-Timing` to James Russel and Daniel; HMAC scheme to Aidan and Joshua; security sign-off for network-facing changes.

## Low-level design

### Middleware chain (in order)

1. Request ID and structured logging
2. Recover from panics
3. CORS: only the frontend origin
4. Identity: `X-User-Id` must be a valid user ID; otherwise `401`
5. Mode resolution: `X-DB-Mode` header, else the global toggle; accepts `1`, `2`, `3` or `A0` to `A13`; anything else gets `400`
6. Mode 1 semaphore: at most 40 concurrent requests in A0; waiting time counts in `queue`
7. Metrics and `Server-Timing` (`db`, `redis`, `queue`, `total`)

### Snowflake IDs

64 bits: 41 bits of milliseconds since 2015-01-01 UTC, 10 bits of worker ID from `WORKER_ID`, 12 bits of sequence. Generation stops with an error if the clock moves back more than 5 ms. The seeder uses the same package with historical timestamps.

### `/explain` sandbox

- `POST /explain` with `{query_name, params, mode_or_step}`. Unknown names get `404`.
- Runs `BEGIN; SET LOCAL statement_timeout = '30s'; EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) …; ROLLBACK;` on a dedicated connection.
- Admin routes only, limited to 5 requests per minute.

### Webhook signing

Header `X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of t + "." + body>`. The runner rejects signatures older than 5 minutes and remembers seen signatures for 10 minutes to block replays.

> Implemented in PR #46: the runner follows [ADR-0026](../adr/0026-runner-signing-contract.md) and the signing cutover in [ADR-0027](../adr/0027-frontend-operator-gateway.md) rather than the header above. It uses `X-Timestamp`, a per-request `X-Nonce` and `X-Signature: sha256=...` over timestamp, nonce, method, path and body; accepts ±300 s; reserves each nonce atomically (reuse returns 401) and keeps it until 10 minutes after acceptance and its timestamp's window has ended; returns 503 instead of evicting a valid entry from a full cache; and rejects the old two-header format and bodies over 1 MiB. Xian's security review (#42) and Aidan's architecture approval remain pending; neither OpenAPI draft nor this implementation constitutes sign-off.

### Secrets

- `.env` files are git-ignored. The HMAC secret, database passwords and the Grafana admin password come from environment variables on each host.
- The project uses no third-party API keys: the Riot API was dropped (ADR-0010).

### Threat model

| Threat | Where | Control |
| --- | --- | --- |
| SQL injection | `/explain`, search | Allowlisted named queries; bound parameters only |
| Data change through EXPLAIN ANALYZE | `/explain` | Always inside a rolled-back transaction |
| Load runner abuse | Host B runner | HMAC signing, replay window, tailnet only, one run at a time |
| Leaked secrets | Repo, CI logs | Git-ignored `.env`, secret scanning in CI, masked CI variables |
| Grafana takeover | Grafana on Host B | Anonymous Viewer role only; admin login required for edits |
| Licence breach on data | Footer, report | Attribution for Oracle's Elixir and Leaguepedia; non-commercial use only |
| Denial of service on the demo | All endpoints | Tailnet only; no public exposure |

## Tasks by phase

- [x] Mon 14 Dec: CI security checks, `.env.example`, git-ignore rules, API skeleton and middleware
- [ ] Tue 15 Dec: Snowflake package, identity, mode resolution, Mode 1 semaphore
- [ ] Wed 16 Dec: `/explain` sandbox and HMAC signing
- [ ] Thu 17 Dec: threat model review with Aidan; security review of open pull requests
- [ ] Fri 18 Dec: review the freeze branch

## Risks and open questions

- `X-User-Id` is impersonation, not auth. The report must say the demo has no real authentication.
