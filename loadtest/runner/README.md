# k6 runner

Small HTTP service that runs on the load-test laptop (ADR-0021) and drives k6
against Host A. Stdlib-only Go module; start with `go run .` in this directory.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `K6_RUNNER_HMAC_KEY` | required | Shared HMAC key; the runner refuses to start without it |
| `RUNNER_ADDR` | `:7070` | Listen address |
| `K6_BIN` | `k6` | k6 binary |
| `TARGET_URL` | `http://host-a:8080` | Passed to k6 as `BASE_URL` |
| `K6_SCRIPTS_DIR` | `../k6` | Directory holding `<preset>.js` |
| `RESULTS_DIR` | `../../results` | Results root; output goes to `<RESULTS_DIR>/<mode_or_step>/<run-id>.json` |

k6 is killed on SIGINT/SIGTERM.

## Authentication

Every request needs:

- `X-Timestamp`: unix seconds (rejected if more than 300 s from the runner's clock)
- `X-Signature`: `sha256=<hex>`, where hex = HMAC-SHA256(key, `timestamp + "\n" + METHOD + "\n" + path + "\n" + body`)

`path` excludes any query string; `body` is empty for GET. Failures return 401.

```sh
KEY=$K6_RUNNER_HMAC_KEY
BODY='{"preset":"smoke","mode_or_step":"mode1","rate_ladder":[100,200],"duration":"60s"}'
TS=$(date +%s)
SIG=$(printf '%s\n%s\n%s\n%s' "$TS" POST /runs "$BODY" \
  | openssl dgst -sha256 -hmac "$KEY" -hex | sed 's/^.* //')
curl -i -X POST http://localhost:7070/runs \
  -H "X-Timestamp: $TS" -H "X-Signature: sha256=$SIG" \
  -H 'Content-Type: application/json' -d "$BODY"
```

## Endpoints

- `POST /runs` — body `{"preset","mode_or_step","rate_ladder":[rps...],"duration":"60s"}`
  (`duration` is per ladder rung). `preset` must match `^[a-z0-9-]+$` and exist as
  `<K6_SCRIPTS_DIR>/<preset>.js`; `mode_or_step` is `mode1|mode2|mode3` or `A<n>[b]`;
  each rung is 1..5000. Returns 201 `{"id"}`, 400 on invalid input, 409 while a run is active.
- `GET /runs/{id}` — `{id, status: running|passed|failed|error, started_at, finished_at, request, summary}`.
  `failed` = k6 exit 99 (thresholds); `error` = any other non-zero exit.
- `GET /runs/{id}/stream` — Server-Sent Events, one
  `data: {"t":<unix>,"rps":..,"p95_ms":..,"error_rate":..}` per second, then `event: done`
  carrying the summary. Late clients get events from now on; finished runs get `done` immediately.
