---
owner: Xian
status: Proposed
spec_version: 2
last_updated: 2026-12-14
id: ADR-0025
title: "Runner signing contract and browser trust boundary"
date: 2026-12-14
author: Joshua
approver: Xian
spec_section: docs/roles/07-platform-security-xian.md#webhook-signing
---

# ADR-0025: Runner signing contract and browser trust boundary

## Planned

[Xian's webhook design](../roles/07-platform-security-xian.md#webhook-signing) specifies one `X-Signature: t=<unix seconds>,v1=<hex>` header, signs `t + "." + body`, rejects old requests and remembers signatures for ten minutes to prevent replay. The admin console starts runs and consumes signed runner metrics.

## Actual

The existing [runner](../../loadtest/runner/README.md) uses separate `X-Timestamp` and `X-Signature: sha256=<hex>` headers. It signs `timestamp + "\n" + METHOD + "\n" + path + "\n" + body`, with the query string excluded and an empty body for GET. Requests may be at most 300 seconds ahead of or behind the runner clock.

The implementation checks the timestamp and HMAC but does not remember used signatures. It also does not provide CORS/preflight handling. Native browser `EventSource` cannot attach the signing headers. A timestamp window alone does not meet the planned replay guarantee, and documenting the current code is not a security sign-off.

## Why it drifted

The OpenAPI draft must describe the runner that already exists so callers do not implement the incompatible older header format. Before building the admin client, Xian and Aidan must approve both the wire protocol and the browser-to-runner trust boundary.

## Decision

**Proposed, not approved or implemented by this change:**

- Use the existing method-and-path-bound HMAC request as the starting point for review. [Proposed ADR-0026](0026-frontend-operator-gateway.md) refines it with a per-request nonce and a clean caller/verifier cutover; neither proposal is approved.
- Restore the planned replay protection before accepting the runner as conforming to the security design. Retention must cover the full permitted timestamp window; Xian owns the implementation and review.
- Keep `K6_RUNNER_HMAC_KEY` in the operator's server-side environment. Never ship it in a frontend bundle, `VITE_*` variable, URL or browser storage.
- Have Xian and Aidan approve a same-origin server-side signing/streaming bridge and its access controls before adding that interface. No bridge route is added or silently assumed by the OpenAPI draft.
- Keep runner p95 labelled as client-side latency; use server-side metrics for the benchmark gate.

## Consequences

The runner section of `api/openapi.yaml` documents existing behavior, while application response details remain a draft for endpoint-owner review. The admin implementation and generated mocks remain gated on contract, architecture and signing-boundary approval. No approval or replay guarantee is claimed here.

## Evidence

- [Runner authentication](../../loadtest/runner/auth.go)
- [Runner HTTP handlers](../../loadtest/runner/main.go)
- [OpenAPI draft](../../api/openapi.yaml)
- [Contract review issue](https://github.com/aidantiu/DBMS-Larp/issues/11)
- [Admin implementation issue](https://github.com/aidantiu/DBMS-Larp/issues/22)
