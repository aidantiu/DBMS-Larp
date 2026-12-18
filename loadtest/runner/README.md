# k6 runner

Small HTTP service that runs on the load-test laptop (ADR-0021) and drives k6
against Host A. Stdlib-only Go module; start with `go run .` in this directory.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `K6_RUNNER_HMAC_KEY` | required | Shared HMAC key; the runner refuses to start without it |
| `RUNNER_ADDR` | `:7070` | Listen address |
| `RUNNER_NONCE_CACHE_MAX` | `100000` | Maximum replay-cache entries; when full of unexpired nonces new requests get 503 |
| `K6_BIN` | `k6` | k6 binary |
| `TARGET_URL` | `http://host-a:8080` | Passed to k6 as `BASE_URL` |
| `K6_SCRIPTS_DIR` | `../k6` | Directory holding `<preset>.js` |
| `RESULTS_DIR` | `../../results` | Results root; output goes to `<RESULTS_DIR>/<mode_or_step>/<run-id>.json` |

On SIGINT/SIGTERM the runner interrupts k6 (SIGINT, then SIGKILL after 10 s) and exits once it has stopped.

## Authentication

Every request needs all three headers:

- `X-Timestamp`: unix seconds, digits only (rejected if more than 300 s from the runner's clock; ±300 s is accepted)
- `X-Nonce`: 32 lowercase hex characters (16 random bytes), unique per request
- `X-Signature`: `sha256=<hex>`, where hex = HMAC-SHA256(key, `timestamp + "\n" + nonce + "\n" + METHOD + "\n" + path + "\n" + body`)

`path` excludes any query string; `body` is empty for GET. Sign and send the same bytes. Header formats and the
1 MiB body limit are checked first, then the HMAC; only then is the nonce reserved. Failures return 401, a body
over 1 MiB returns 413, and 503 means the nonce cache is full of unexpired entries.

A nonce is reserved before the handler runs, so reuse returns 401 even if the first request failed. Each nonce is
kept until both 10 minutes after first acceptance and the end of its timestamp's ±300 s window; entries are never
evicted early. Retrying a request needs a new nonce (and a retried `POST /runs` is not idempotent). The cache is in
memory, so a runner restart forgets it. The old two-header format (no `X-Nonce`) is rejected.

Implemented in PR #46 per ADR-0027; Xian's security review (#42) is still pending.

```sh
KEY=$K6_RUNNER_HMAC_KEY
BODY='{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[100,200],"duration":"60s"}'
TS=$(date +%s)
NONCE=$(openssl rand -hex 16)
SIG=$(printf '%s\n%s\n%s\n%s\n%s' "$TS" "$NONCE" POST /runs "$BODY" \
  | openssl dgst -sha256 -hmac "$KEY" -hex | sed 's/^.* //')
curl -i -X POST http://localhost:7070/runs \
  -H "X-Timestamp: $TS" -H "X-Nonce: $NONCE" -H "X-Signature: sha256=$SIG" \
  -H 'Content-Type: application/json' -d "$BODY"
```

## Endpoints

- `POST /runs` — body `{"preset","mode_or_step","rate_ladder":[rps...],"duration":"60s"}`
  (`duration` is per ladder rung). `preset` must match `^[a-z0-9-]+$` and exist as
  `<K6_SCRIPTS_DIR>/<preset>.js`; `mode_or_step` is `mode1|mode2|mode3` or `A<n>[b]`;
  each rung is 1..5000. Returns 201 `{"id"}`, 400 on invalid input, 409 while a run is active.
- `GET /runs/{id}` — `{id, status: running|passed|failed|error|cancelled, started_at, finished_at, request, summary}`.
  `failed` = k6 exit 99 (thresholds); `error` = any other non-zero exit; `cancelled` = stopped by `POST /runs/{id}/cancel`.
- `POST /runs/{id}/cancel` — empty body. Sends k6 SIGINT (SIGKILL after 10 s) so it still writes its summary;
  the run ends `cancelled`, its result file is still written, and it is never valid evidence. 202 with the
  record, 409 if the run already finished, 404 if unknown.
- `GET /runs/{id}/stream` — Server-Sent Events, one
  `data: {"t":<unix>,"rps":..,"p95_ms":..,"error_rate":..}` per second, then `event: done`
  carrying the summary. Late clients get events from now on; finished runs get `done` immediately.
