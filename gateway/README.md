# Local operator gateway

Go service for the [ADR-0027](../docs/adr/0027-frontend-operator-gateway.md) browser boundary, accepted by Aidan in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7838789433). It serves the built frontend, forwards fixed application routes, signs runner requests server-side and provides registry-only monitoring reads. It is outside the direct k6-to-API benchmark path.

## Start

Build the frontend first; the gateway never starts Vite or development mocks:

```sh
cd web
npm ci
npm run build
cd ../gateway
# Supply exactly the same server-side key configured on the local runner.
read -rs -p 'Runner HMAC key: ' K6_RUNNER_HMAC_KEY; echo
export K6_RUNNER_HMAC_KEY
# Supply exactly the EXPLAIN_HMAC_KEY configured for the API on Host A.
read -rs -p 'Explain HMAC key: ' EXPLAIN_HMAC_KEY; echo
export EXPLAIN_HMAC_KEY
export GATEWAY_API_URL=http://host-a:8080
export GATEWAY_RUNNER_URL=http://127.0.0.1:7070
export GATEWAY_API_MODES=1,2
go run .
```

Open **[http://127.0.0.1:3000/app](http://127.0.0.1:3000/app)**. Use an existing seeded user ID; the development fixture includes `1789000000000000101`. The fixture is synthetic development data, not the approved full seed. `localhost:3000` is a different Host and is intentionally refused. The API and runner must already be running; unavailable services produce errors, never mock success. Deploy the API revision containing `GET /me` and `GET /me/servers`: the older messaging-only binary returns 404 for discovery. These routes use the existing reference-query registry and pooled reads outside the ablation workload.

The API mode selector changes a request header, not the physical database. Aidan must prepare the corresponding schema with the existing CLI before a run. Mode 3/A12/A13 must not be enabled unless their optional implementations are deployed. This service adds no shell, migration, snapshot-restore or Before/After action endpoint; Aidan's [#64](https://github.com/aidantiu/DBMS-Larp/issues/64) is a separate workflow.

## Configuration

Environment values are read at startup. No `.env` file is loaded implicitly.

| Setting | Default / purpose |
| --- | --- |
| `GATEWAY_ADDR` | `127.0.0.1:3000`; literal loopback IP and port only |
| `GATEWAY_API_URL` | `http://host-a:8080`; fixed API root, no credentials/query/fragment |
| `GATEWAY_RUNNER_URL` | `http://127.0.0.1:7070`; fixed loopback runner root |
| `GATEWAY_SITE_PIN` | Unset; with a public origin, a shared PIN (6+ characters). Every page and route then shows a PIN form until the PIN is entered; a correct PIN sets a 12-hour `HttpOnly`, `Secure` pass cookie signed with a per-process key (a restart signs everyone out). At most 10 attempts per minute in total. |
| `GATEWAY_PUBLIC_ORIGIN` | Unset; an `https://` origin such as `https://dbms.ymnwri.com` when a TLS tunnel on the same host fronts the gateway. It replaces the loopback origin: only that Host and Origin are accepted and the session cookie is `Secure`. The listener stays on loopback. See [the public demo site](../infra/site/README.md). |
| `K6_RUNNER_HMAC_KEY` | Required; exact runner key bytes, never a `VITE_` variable |
| `EXPLAIN_HMAC_KEY` | Required; exact bytes of the API's key for signing `POST /explain`, never a `VITE_` variable |
| `GATEWAY_API_MODES` | `1,2`; comma-separated explicit active API selections; empty disables API choices; A9 rejected |
| `GATEWAY_WEB_DIR` | `../web/dist`, relative to the process working directory |
| `GATEWAY_MONITORING_REGISTRY` | `../web/src/features/monitoring/dashboards.json`; shared with the frontend and Vite monitoring adapter |
| `GATEWAY_UPSTREAM_TIMEOUT` | `45s`; bounded upstream requests/header wait; SSE continues until disconnect or session revocation/expiry |
| `PROMETHEUS_URL` | Optional fixed Prometheus root; takes precedence over Grafana |
| `GRAFANA_URL` + `GRAFANA_TOKEN` | Optional fixed Grafana root and server-only Viewer token; datasource proxy uid `prometheus` |

For a packaged deployment, include the built assets and canonical registry and set their paths explicitly. Do not place credentials inside the asset directory. The gateway serves only the SPA entrypoints and regular `/assets/*` files; it does not serve source files, directory listings, `.env` files or a development service worker.

## Sessions and forwarding

- Exact configured Host, same-origin Fetch Metadata and matching Origin when present are required for dynamic requests. Forwarded headers do not grant trust; CORS is not enabled.
- `GET /session` reuses or creates an eight-hour, memory-only operator session. Its opaque cookie is HttpOnly/SameSite=Strict; the distinct CSRF token is returned in JSON and kept in browser memory. This is a local demonstration boundary, not production user authentication or encrypted transport.
- Every `/api/*` and `/runner/*` request, including GET/SSE, needs both cookie and `X-Operator-CSRF`. Demo `X-User-Id` is separate from operator authentication. `DELETE /session` revokes the session and closes its gateway streams, not the k6 process. Restart revokes all sessions. At the session capacity bound, new bootstrap requests fail rather than evict an active operator.
- Request paths, methods, query parameters, modes and runner presets are allowlisted. Bodies above 1 MiB are rejected. Match idempotency keys and raw request bytes are preserved; an ambiguous write is never automatically resubmitted.
- Runner requests and `POST /api/explain` are signed with a fresh nonce in the existing three-header protocol, each with its own key. Browser cookie, authorization, forwarding, CSRF and signing headers are not passed upstream. Upstream credentials, cookies and signatures are not returned to the browser.
- Responses retain application status, JSON, `Server-Timing`, `X-Query-Time-Ms` and retry timing. Gateway errors use 502/504 without disclosing transport details. SSE is flushed incrementally and cancelled on browser disconnect, logout, expiry or shutdown.

`/admin/metrics` and read-only `/monitoring/*` need no operator session, as documented in ADR-0027. Monitoring still requires the exact gateway Host and same-origin fetches. The browser selects only registered dashboard/panel/ref IDs and variables; it cannot provide PromQL or an upstream URL. With no monitoring upstream configured, panels report an honest 503. Values and source data are not fabricated.

## Checks

```sh
cd gateway
go vet ./...
go test -race -count=1 ./...
go build -o /tmp/dbms-operator-gateway .
```

Tests exercise session/origin/CSRF boundaries, expiry/revocation, raw-byte forwarding and signing, response streaming, request bounds, monitoring query constraints and static-file isolation. HTTP test upstreams are not load-test or Host A evidence. Real API/browser integration, the full-data gate, feature freeze and rehearsals have separate acceptance records in [#27](https://github.com/aidantiu/DBMS-Larp/issues/27).
