---
owner: Xian
status: Proposed
spec_version: 2
last_updated: 2026-12-18
id: ADR-0026
title: "Runner signing contract and browser trust boundary"
date: 2026-12-14
author: Joshua
approver: Xian
spec_section: docs/roles/07-platform-security-xian.md#webhook-signing
---

# ADR-0026: Runner signing contract and browser trust boundary

## Planned

[Xian's webhook design](../roles/07-platform-security-xian.md#webhook-signing) specifies one `X-Signature: t=<unix seconds>,v1=<hex>` header, signs `t + "." + body`, rejects old requests and remembers signatures for ten minutes to prevent replay. The admin console starts runs and consumes signed runner metrics.

## Actual

Before PR #46 the [runner](../../loadtest/runner/README.md) used separate `X-Timestamp` and `X-Signature: sha256=<hex>` headers, signed `timestamp + "\n" + METHOD + "\n" + path + "\n" + body`, and did not remember used signatures. A timestamp window alone did not meet the planned replay guarantee.

PR #46 implements the [ADR-0027](0027-frontend-operator-gateway.md#proposed-upstream-signing-cutover) cutover: `X-Timestamp`, a per-request `X-Nonce` (32 lowercase hex characters) and `X-Signature: sha256=<hex>` over `timestamp + "\n" + nonce + "\n" + METHOD + "\n" + path + "\n" + body`, with the query string excluded and an empty body for GET. The ±300 second window is inclusive. The runner reserves each nonce atomically before the handler runs, rejects reuse with 401, retains it until 10 minutes after acceptance and its timestamp is outside the window, and returns 503 rather than evict a valid entry when the cache bound is reached. Bodies over 1 MiB are rejected with 413. The old two-header format is rejected. The runner still provides no CORS/preflight handling, and native browser `EventSource` cannot attach the signing headers.

## Why it drifted

The OpenAPI draft must describe the runner as implemented so callers do not use the incompatible older header format. Before building the admin client, Xian and Aidan must approve both the wire protocol and the browser-to-runner trust boundary.

## Decision

**Runner-side cutover implemented in PR #46.** Xian posted a one-line sign-off comment for identity, EXPLAIN and operator signing (no detailed review) in [#42](https://github.com/aidantiu/DBMS-Larp/issues/42#issuecomment-7775213063). Aidan separately recorded a frontend owner waiver in ADR-0028. Neither record accepts the unimplemented browser gateway; the exact signing/session boundary remains subject to the [ADR-0027 decision request](0027-frontend-operator-gateway.md#gateway-decision-requested). This ADR remains Proposed.

- The method-and-path-bound HMAC request now carries the per-request nonce and replay protection specified by [ADR-0027](0027-frontend-operator-gateway.md), applied as a clean verifier/caller cutover (runner, `loadtest/run-step.sh`, README, OpenAPI).
- Retention covers the full permitted timestamp window; Xian owns the security review.
- Keep `K6_RUNNER_HMAC_KEY` in the operator's server-side environment. Never ship it in a frontend bundle, `VITE_*` variable, URL or browser storage.
- Have Xian and Aidan approve a same-origin server-side signing/streaming bridge and its access controls before adding that interface. No bridge route is added or silently assumed by the OpenAPI draft.
- Keep runner p95 labelled as client-side latency; use server-side metrics for the benchmark gate.

## Consequences

The runner section of `api/openapi.yaml` documents the implemented behavior. The frontend and application endpoints have merged under their recorded scoped reviews and owner waiver, but real admin integration still requires the missing gateway. Runner replay protection and its scoped sign-off do not establish browser session/CSRF or gateway-signer acceptance.

## Evidence

- [Runner authentication](../../loadtest/runner/auth.go)
- [Runner HTTP handlers](../../loadtest/runner/main.go)
- [OpenAPI draft](../../api/openapi.yaml)
- [Contract review issue](https://github.com/aidantiu/DBMS-Larp/issues/11)
- [Admin implementation issue](https://github.com/aidantiu/DBMS-Larp/issues/22)
