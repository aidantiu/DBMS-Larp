---
owner: Aidan
status: Accepted
spec_version: 2
last_updated: 2026-12-18
id: ADR-0027
title: "Frontend discovery and a loopback operator gateway"
date: 2026-12-14
author: Joshua
approver: Aidan
spec_section: docs/roles/01-project-lead-joshua.md#low-level-design-frontend
---

# ADR-0027: Frontend discovery and a loopback operator gateway

**Accepted by Aidan on 18 December 2026:** [explicit gateway decision in #11](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7838789433). He authorized implementation on Xian's existing [identity/EXPLAIN/operator-signing comment](https://github.com/aidantiu/DBMS-Larp/issues/42#issuecomment-7775213063); no separate detailed gateway security review is claimed. James Russel's [messaging/discovery approval](https://github.com/aidantiu/DBMS-Larp/issues/40#issuecomment-7732644729), Daniel's [match/rank and gateway-consumer approval](https://github.com/aidantiu/DBMS-Larp/issues/41#issuecomment-7777620704), Joshua's [409 policy acceptance](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7831430104), and Aidan's earlier [frontend owner waiver](0028-frontend-draft-branch-exception.md#owner-waiver-17-december-2026) remain separate scoped records.

## Planned

The frontend in [PR #44](https://github.com/aidantiu/DBMS-Larp/pull/44), API endpoints in [PR #47](https://github.com/aidantiu/DBMS-Larp/pull/47)/[#48](https://github.com/aidantiu/DBMS-Larp/pull/48), and runner nonce/replay implementation in [PR #46](https://github.com/aidantiu/DBMS-Larp/pull/46) preceded this bridge. The [Go operator gateway](../../gateway/README.md) now supplies the approved session, fixed proxy, signing and streaming boundary. The browser never holds the runner key or calls the runner cross-origin.

## Proposed deployment

Run a small Go operator gateway on **Aidan's laptop**, listening only on `127.0.0.1:3000`. It serves the built React assets and proxies only the explicitly allowed application and runner routes. The runner listens on `127.0.0.1:7070`; the Go API remains at `http://host-a:8080`. Local development may configure a local Go API instead. This adds no service on Host A and gives developers no tailnet or host-shell access.

```mermaid
flowchart LR
  browser["Aidan's browser"] -->|"same origin: assets, session, API, stream"| gateway["Operator gateway: 127.0.0.1:3000"]
  gateway -->|"/api: demo identity + selected mode"| api["Go API: host-a:8080"]
  gateway -->|"/runner: server-side HMAC"| runner["k6 runner: 127.0.0.1:7070"]
  runner -->|"measured workload, directly"| api
```

The gateway is not in the k6-to-API benchmark path. It preserves upstream `Server-Timing` and `X-Query-Time-Ms`; proxy/browser latency must not be presented as the server-side gate measurement. Runner `p95_ms` remains explicitly **client-side k6 latency**. Server-side gate p95 stays in the Go API metrics and Grafana, linked rather than embedded.

Benchmark targets remain those in [accepted ADR-0025](0025-realistic-latency-targets.md). This proposal changes no workload rate or latency/error threshold.

## Frontend interfaces

The [application OpenAPI contract](../../api/openapi.yaml) describes two implemented, mode-independent metadata reads:

| Route | Owner | Result |
| --- | --- | --- |
| `GET /me` | Xian | The selected existing demo user's string `id` and `name`; invalid identity returns 401 |
| `GET /me/servers?after={serverId}&limit=50` | Xian, reviewed by James Russel | That user's memberships, ordered by numeric server ID ascending; at most 50 `{id, name}` entries and nullable `next_after` |

Discovery uses the normalized reference users, servers and memberships seeded alongside both data representations. It is outside the measured ablation workload; no discovery join is added to Mode 1's measured message or rank queries. An empty membership list is a real empty state, not a reason to invent a server or silently choose another user.

Frontend entry starts with an existing seeded user ID supplied by the operator. IDs remain strings, including cursors and team members. Load that user's server pages, then the existing channel-list endpoint. Default navigation uses the first returned server and channel only when they exist. For a deep link, load membership pages until its server is found or the list ends; a nonexistent or inaccessible target shows an error rather than navigating to a fabricated replacement.

The [gateway OpenAPI contract](../../api/frontend-gateway.openapi.yaml) defines the browser-facing session, `/api`, `/runner` and registry-only `/monitoring` surfaces. The proxy reuses the application schemas rather than introducing a second message, match or rank format.

### Mode and query state

- The UI chooses `1`, `2`, `3` or an active step ID per request through `X-DB-Mode`. It does not mutate a process-wide database mode. A9 is unavailable; A1b and A8b remain valid.
- `GET /session` reports the operator-configured allowed API modes, not a fabricated health check. Mode 3/A12/A13 must be explicitly enabled only after that Should scope is deployed. Upstream failures remain visible; never silently fall back to another mode.
- Selecting a step does **not** apply SQL migrations or start a benchmark. Aidan prepares the physical step with the existing CLI run script. No SSH, migration or arbitrary-command endpoint is added to the gateway.
- Namespace query keys by demo user, mode, server, channel and cursor as appropriate. Changing identity or mode cancels obsolete reads and invalidates that namespace; it never retries or resubmits a write.
- OFFSET pages apply through A2, including A1b; keyset history starts at A3. Search changes semantics at A7. The UI must not label these as equivalent results.
- EXPLAIN comparisons issue two independent allowlisted requests with explicit `mode_or_step` bodies. No global toggle, raw SQL or shared mutable comparison mode is needed.

## Operator session and browser boundary

This is a local demonstration boundary, **not production user authentication**. The threat model excludes an attacker already executing code as Aidan on the laptop.

1. Bind to loopback only and accept only the configured `Host` and origin (`http://127.0.0.1:3000` by default). Do not infer trust from forwarded headers. This blocks access through rebinding hostnames.
2. Serve static HTML/assets without secrets. `GET /session` is the sole session bootstrap and must be a same-origin browser fetch, enforced with Fetch Metadata and an exact `Origin` when present. Reject cross-site bootstrap requests with 403; do not enable CORS.
3. Issue a cryptographically random opaque `operator_session` cookie (`HttpOnly; SameSite=Strict; Path=/`) and a separate random CSRF token returned only in the same-origin JSON response. Keep both server-side records in memory, reuse an existing valid session, expire sessions after eight hours and invalidate on logout/restart. Omit cookie `Expires`/`Max-Age`; server-side expiry and revocation remain authoritative even if a browser restores its session. This loopback HTTP design does not claim transport encryption.
4. Require the session cookie and `X-Operator-CSRF` on **every dynamic proxy request**, including GET and SSE. Exception: the read-only `/monitoring/*` reads behind `/admin/metrics` ([#60](https://github.com/aidantiu/DBMS-Larp/issues/60)) need no session, so the dashboards can be shared without Grafana access; they accept only same-origin requests and run only registry PromQL built server-side. Validate origin/Fetch Metadata before proxying. Missing/expired sessions return 401; invalid origin or CSRF returns 403. `DELETE /session` requires both and revokes the session. Track streams by session and close them on logout or expiry; the independent k6 run is not cancelled.
5. Set `Cache-Control: no-store` on session and dynamic responses. Disallow framing and third-party scripts with CSP. Render message content and EXPLAIN data as text, never executable HTML.
6. Browser requests may supply demo `X-User-Id` and `X-DB-Mode` for allowlisted Go API routes. Strip incoming signing, authorization, cookie and forwarding headers before constructing upstream requests. Browser identity is not operator-session identity and is never an authorization credential for the runner.
7. Fixed upstreams come only from operator startup configuration. Never accept a client-supplied upstream URL, command, SQL text, script path or filesystem path. Reject unknown routes, methods and unsupported runner query parameters; do not turn the gateway into an open proxy.
8. Stream response bodies and SSE without buffering the whole response. Only bounded runner request bodies need buffering for signing; reject bodies above 1 MiB with 413, not a silently accepted prefix. No HMAC key, signature or nonce is returned to the browser or written to logs.

The browser reads SSE with `fetch` so it can send the CSRF header and cookies. A reconnect is a newly authenticated GET, not a replay of a captured upstream request. The runner has no event replay; fetch its current run record after reconnect or a lost `done` event. Show missing/stale metrics explicitly, never replace them with zero. Do not automatically retry run creation or message/match writes after an ambiguous proxy failure. Match retries initiated by the operator retain the original `Idempotency-Key`.

## Proposed upstream signing cutover

**Runner side implemented in PR #46; gateway caller implemented in [gateway/proxy.go](../../gateway/proxy.go).** Aidan's explicit acceptance above authorizes this session/proxy/signing design. The gateway uses the existing nonce-bound protocol; the verifier does not accept the obsolete two-header format.

Timestamp-only signature deduplication would reject legitimate identical GETs made within the same second. Refine ADR-0026 with a per-request nonce, rather than weakening replay protection or delaying requests:

- Headers: `X-Timestamp: <unix seconds>`, `X-Nonce: <32 lowercase hexadecimal characters from 16 random bytes>`, `X-Signature: sha256=<hex HMAC-SHA256>`.
- Sign exact bytes: `timestamp + "\n" + nonce + "\n" + METHOD + "\n" + path + "\n" + body`. Runner routes have no query parameters; GET body is empty. Sign and send the same body bytes, without reserialization.
- Keep the existing inclusive ±300-second clock window and constant-time HMAC comparison. Validate bounded inputs and HMAC before allocating replay-cache entries.
- Atomically reserve each valid nonce before invoking its handler. Reuse returns 401 even if the first request returned an application error. Retain the nonce until **both** ten minutes since first acceptance have elapsed and its timestamp is outside the accepted skew window. Never evict a still-valid entry to admit another request; reject new work with 503 when the configured cache bound is exhausted.
- A fresh nonce allows two otherwise identical GETs in the same second. A retry gets a new nonce; this does not make an ambiguous `POST /runs` idempotent, so the gateway and UI must not retry it automatically.
- Migrate the runner verifier, gateway signer, `loadtest/run-step.sh`, runner README, OpenAPI runner security section and affected tests in one clean cutover. The runner, `run-step.sh`, README, OpenAPI and tests are migrated in PR #46; the gateway signer follows with the gateway. The runner does not accept both old and new formats.

The runner section of `api/openapi.yaml` describes the implemented three-header protocol. The gateway's browser contract never exposes either upstream signing format.

## Gateway decision requested

Resolved by [Aidan's explicit 18 December acceptance](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7838789433) for [integration task #27](https://github.com/aidantiu/DBMS-Larp/issues/27). He accepted the session, fixed proxy and signing/streaming boundary on the existing scoped Xian comment; implementation does not wait for another design approval. Implementation review, real service integration and delivery acceptance remain distinct from that design decision.

### Implementation and evidence handoff after approval

1. Implement one loopback Go service serving the built frontend, with the session and fixed-route proxy defined by the gateway contract. Keep API tokens and the runner key server-side.
2. Add the signer for the runner's existing three-header protocol and stream SSE without buffering or automatic write retries. Do not change the direct k6-to-API workload path.
3. Verify the acceptance cases below against local API/runner services and a small, explicitly labelled SQL fixture. Ethan's full seed is not required to develop the bridge, but fixture proof is not full-data benchmark evidence.
4. Aidan supplies the operator-side configuration, existing demo identity and approved deployment access. Verify real `/app` reads/writes/ranks/matches and `/admin` run recovery/EXPLAIN through the browser before recording integration complete.
5. Leave the full-data load gate, feature freeze and both rehearsals unchecked until their own evidence exists. Ethan's [seed task #14](https://github.com/aidantiu/DBMS-Larp/issues/14) and Aidan's [gate task #24](https://github.com/aidantiu/DBMS-Larp/issues/24) remain separate dependencies.

## Approval and implementation acceptance

| Check | Required evidence before implementation is accepted |
| --- | --- |
| Ownership | Aidan's explicit ADR-0027 acceptance in #11 on Xian's existing scoped comment; endpoint-consumer reviews from James Russel and Daniel; no separate detailed Xian review claimed |
| Discovery | Correct selected user, ordered memberships, empty list, multi-page/deep-link resolution, invalid cursor and string IDs above JavaScript's safe integer limit |
| Mode isolation | Switching user/mode cannot reuse another query namespace; A9 rejected; optional modes not silently substituted; no migration from a UI selector |
| Session boundary | Cross-site/DNS-rebinding requests, absent/expired cookie, wrong CSRF, logout/restart and framing are rejected; no browser-accessible HMAC secret |
| Replay | Captured nonce rejected atomically, parallel duplicates execute once, two same-second fresh nonces succeed, clock-window boundaries and full-cache behavior tested |
| Proxy | Fixed method/path allowlist, oversized-body rejection, preserved timing/error statuses, no signing-header leakage and no automatic write retry |
| Streaming | CSRF-bearing fetch stream, disconnect/reconnect, completed runs and missing final events handled without fabricated metrics or resumed-event claims |
| Benchmark separation | k6 still calls Host A directly; client p95 is not labelled as server p95; no gateway overhead enters the declared server-side gate |

## Amendment: public demo site (proposed, #93)

For the demo, Aidan asked for the console at `https://dbms.ymnwri.com` ([#93](https://github.com/aidantiu/DBMS-Larp/issues/93)). The [public demo site](../../infra/site/README.md) runs this gateway on Host A behind a Cloudflare Tunnel, open to anyone who knows a shared PIN (Aidan's choice). `GATEWAY_PUBLIC_ORIGIN` makes that HTTPS origin the only accepted Host/Origin; the listener stays on loopback, Fetch-Metadata, session and CSRF rules are unchanged, and cookies are always `Secure`. `GATEWAY_SITE_PIN` puts a PIN page in front of every page and route, limited to 10 attempts per minute in total. The k6 runner stays on the laptop and reaches Host A's loopback through `ssh -R`, so the runner is still never exposed. This widens the browser boundary from one laptop to anyone with the PIN, who can start load tests, send messages, record matches and run EXPLAIN on Host A, so it needs Xian's security sign-off before the demo.

## Consequences

The additional local Go service keeps browser-held secrets and cross-origin runner access out of the operator demo while leaving Host A unchanged. Its [startup/configuration guide](../../gateway/README.md) describes the built assets, shared dashboard registry, exact loopback origin and existing API/runner prerequisites. Discovery reads remain outside the measured workload. Local service tests do not prove Host A deployment, a full-data benchmark, feature freeze or rehearsals.

## Evidence

- [Earlier contract review PR](https://github.com/aidantiu/DBMS-Larp/pull/30) and [review task](https://github.com/aidantiu/DBMS-Larp/issues/11)
- [Admin task](https://github.com/aidantiu/DBMS-Larp/issues/22) and [app task](https://github.com/aidantiu/DBMS-Larp/issues/23)
- [Runner authentication](../../loadtest/runner/auth.go), [HTTP handlers](../../loadtest/runner/main.go), [signing caller](../../loadtest/run-step.sh) and [tests](../../loadtest/runner/main_test.go)
- [Accepted infrastructure architecture](../architecture.md), unchanged by this proposal
