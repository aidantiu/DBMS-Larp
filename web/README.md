# Frontend

React `/app` workspace and `/admin` console, merged in [PR #44](https://github.com/aidantiu/DBMS-Larp/pull/44) after [ADR-0028](../docs/adr/0028-frontend-draft-branch-exception.md) was accepted in [PR #49](https://github.com/aidantiu/DBMS-Larp/pull/49) and Aidan recorded the frontend owner waiver. Scoped endpoint reviews are recorded in [#40](https://github.com/aidantiu/DBMS-Larp/issues/40#issuecomment-7732644729), [#41](https://github.com/aidantiu/DBMS-Larp/issues/41#issuecomment-7777620704) and [#42](https://github.com/aidantiu/DBMS-Larp/issues/42#issuecomment-7775213063). This does **not** prove Host A integration or benchmark acceptance. Aidan accepted [ADR-0027](../docs/adr/0027-frontend-operator-gateway.md#gateway-decision-requested); the [operator gateway](../gateway/README.md) supplies the real session/proxy/signing boundary for [#27](https://github.com/aidantiu/DBMS-Larp/issues/27).

## Run everything (`npm run dev`)

```sh
cd web
npm ci
npm run dev
```

One command starts the k6 runner (`go run .` in `loadtest/runner`), the [operator gateway](../gateway/README.md) (`go run .` in `gateway/`, on `127.0.0.1:3000`) and Vite, all with `loadtest/.env`. Add `EXPLAIN_HMAC_KEY` (the API's key on Host A) to `loadtest/.env` next to `K6_RUNNER_HMAC_KEY`; without both, the command stops with an error. A runner or gateway already listening on its port (an ablation's runner, say) is reused and left running. Ctrl-C stops what the command started.

- `/app` (Discord view) and `/admin`: the real Host A API. Vite proxies `/session`, `/api/*` and `/runner/*` to the gateway, which signs runner and EXPLAIN requests server-side. Pick the **Admin** player, a user from the full seed.
- `/admin/metrics` and `/demo`: real Prometheus and the real runner, as described below.

`npm run dev:vite` is Vite alone, proxying to a gateway you start yourself.

## Run the explicit mock workspace

Use Node 22.12 or newer.

```sh
cd web
npm ci
npm run dev:mock
```

Open <http://127.0.0.1:5173>. Choose the Faker or Chovy fixture. Faker can view both synthetic servers; Chovy can view only LEC. All Snowflake IDs remain decimal strings.

- `/app`: servers/channels, ranked messages, older history, committed sends, leaderboard and two-team match simulation. Mode 1 and A0–A2 (including A1b) use OFFSET; Mode 2/3 and A3 onward use keyset cursors. Source credits for Oracle’s Elixir and Leaguepedia appear in the sidebar footer without moving the profile dock. Search and Jump to Oldest remain optional, unimplemented UI.
- `/admin`: a visible request mode/step selector, load preset/ladder/hold form, run observation/reconnection/status recovery and independent two-plan EXPLAIN comparison. `?run=` restores observation on remount. Changing request mode never applies migrations or changes an existing run. Stopping observation does not cancel the runner. When the public, read-only `VITE_GRAFANA_URL` is configured at build time, **Open Grafana** opens that URL in a separate tab; no dashboard is embedded and no missing-configuration hint is shown. Never include credentials in that URL.
- `/admin`, `/admin/metrics` and `/demo` share one shell. The sidebar links **Benchmark console**, **Monitoring**, **Live load test** and **Back to workspace**; at 820px and below it becomes a bar across the top. Switching pages in the sidebar keeps the chosen player and request mode, and each admin page gets back its last address, so `?run=` and the monitoring time range, refresh and variables return with it. Plan comparisons are not kept. A full reload clears the player, the mode and the remembered addresses; choose the player again and `?run=` in the address resumes observation.
- The mock runs in compressed time without k6. Metrics, plans and fixed ±16 rating deltas are **synthetic, not benchmark evidence**. Mock data resets on page reload. Match retry keys/payloads are retained in session storage by user/server until resolved or explicitly discarded; a retry does not silently become a new match.
- Mock EXPLAIN requests use the reviewed query registry's names, parameter counts and step availability; the displayed plans remain explicitly synthetic. The merged match contract in [PR #47](https://github.com/aidantiu/DBMS-Larp/pull/47) returns HTTP 409 with no changes applied for same-key/different-payload reuse; Joshua accepted that policy in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7831430104). A fixture does not prove real-server enforcement or integration.

The frontend is on `main`. `npm run dev:mock` mocks every route, including `/demo` and `/admin/metrics`; `npm run dev` and `npm run dev:vite` mock nothing. For real services everywhere, build with `npm run build`, then start the [Go operator gateway](../gateway/README.md) and open **[http://127.0.0.1:3000/app](http://127.0.0.1:3000/app)**. It serves the built assets and `/session`, `/api/*`, `/runner/*` and registry-only `/monitoring/*` on one origin. Production builds do not start mocks or include the mock worker. No browser HMAC key is configured.

Do not put credentials or signing keys in any `VITE_` variable.

## Monitoring dashboards (`/admin/metrics`)

**Monitoring** in the admin sidebar opens `/admin/metrics`: the Grafana dashboard `DBMS / Host A` (API latency, Postgres, containers and the per-step ablation rows) rebuilt with the same panels, layout, units, legends, `mode`/`step`/`route` variables, PromQL and default time range, read from the Host B Prometheus. Viewers need no Grafana login, operator session or demo identity; every panel's **PromQL** button shows the exact query.

The browser only names a panel query. The Go gateway and Vite dev/preview adapter share the canonical `src/features/monitoring/dashboards.json` registry; each builds PromQL server-side rather than accepting it from the browser. Vite reads server-side settings from untracked `web/.env.local`; the Go gateway reads its process environment (no `VITE_` prefix, never bundled). Set one of:

```sh
# Direct, e.g. after: kubectl -n monitoring port-forward svc/kube-prometheus-stack-prometheus 9090
PROMETHEUS_URL=http://127.0.0.1:9090
# Or through Grafana's datasource proxy with a Viewer service-account token (Grafana must be running)
GRAFANA_URL=http://100.90.142.25:30300
GRAFANA_TOKEN=glsa_…
```

Without either, panels show "Monitoring is not configured on this server". `npm run dev:mock` serves labelled synthetic series instead. To share the page, run `npm run build && npm run preview -- --host <tailscale-ip>`; only `/admin/metrics` works without the operator gateway.

## Live load test (`/demo`)

**Live load test** in the admin sidebar opens `/demo`, the page shown to the professor (#58). **Start load test** starts one of two fixed presets through the k6 runner: **Before optimization** (Mode 1, `25,50,100,200` RPS) or **After optimization** (Mode 2, `100,200,400,600,800,1000` RPS), 30 s per rung. First it restores Host A to the matching snapshot (Before: `baseline`, A0 bloated; After: `prepared-A11`, made by `loadtest/demo-snapshots.sh`) with `loadtest/pg-snapshot.sh` over SSH, then runs a discarded 30 s warm-up; the page shows each phase (#64). It refuses while `run-step.sh` or `run-ablation.sh` is using Host A; `DEMO_DB_SWITCH=off` skips the restore. k6 sends traffic from this laptop straight to Host A; the browser and Vite only start and watch the run.

- Header: run ID, preset, ladder, current rung, elapsed time and k6's live client-side RPS / p95 / errors from the runner stream.
- Rung strip: per rung, server RPS, median server p95 and error ratio from Prometheus after the first 15 s of the rung, with PASS (p95 < 200 ms, errors < 1%, at least 95% of the target served) or FAIL, and the ADR-0030 gate at the 1,000 RPS rung. These are live readings; gate evidence is the stored `run-step.sh` run.
- Left: the Grafana `DBMS / Host A` panels (RPS, latency, errors, Postgres and container CPU). Grafana sends `X-Frame-Options: deny`, so they are drawn here from the same Prometheus; **Open in Grafana** links the run's time range when `VITE_GRAFANA_URL` is set.
- Right: the raw PromQL under each chart (API: 10 s windows, scraped every 2 s; cAdvisor and Postgres: 30 s), with the 1,000 RPS gate and the 200 ms / 400 ms SLO lines.
- After the run: k6's summary, the runner record path `results/<mode>/<run-id>.json`, a Prometheus snapshot download and the Grafana range link. **Stop** cancels a run this page started (status `cancelled`, never evidence); a run started elsewhere, such as the overnight ablation, is shown but not stoppable.

`npm run dev` on this laptop starts (or reuses) the runner; open <http://127.0.0.1:5173/demo>. The server reads `K6_RUNNER_HMAC_KEY` and `RUNNER_URL` from `loadtest/.env` (or `web/.env.local`) and signs each runner request; the key never reaches the browser. Runner routes answer only loopback clients on a `localhost`/`127.0.0.1` Host, so sharing `vite preview --host <tailscale-ip>` exposes no load-test control. Prometheus settings are the same as for `/admin/metrics`. `npm run dev:mock` runs a compressed, labelled synthetic ladder.

## Appearance and controls

- Open the profile gear for **User settings**. **Ctrl+Shift+D** toggles the hidden **DBMS controls**, including request mode and links to the workspace/benchmark console. The workspace has no separate lab header.
- Appearance offers **Light, Dark, Night and Onyx**, plus 14/16/18px message text. Preferences survive reloads; **Reset preferences** clears only this app's saved appearance settings. Palettes are inspired by [Discord's appearance options](https://support.discord.com/hc/en-us/articles/207260127-How-to-Change-Discord-Color-Themes-and-Customize-Appearance-Settings); Night is this app's deeper cool-toned preset.
- Accessibility controls **200ms motion**. Turning animations off, or enabling system reduced motion, removes movement and skips the match preview's artificial delay.
- **Play match** can shuffle a local-demo lineup and preview the draw before sending. Preview progress is not real match progress. Only a committed server response updates ranks; ambiguous requests retain the same retry key and payload. An authentication rejection on a retry does not resolve the earlier request: its original key remains available after refreshing the operator session. Against a real gateway, enter completed results explicitly—no browser-generated real-game outcome.
- The profile's **Local demo** status means no VPC connection. **Gateway online** means only that the operator session endpoint responded, not verified VPC/database health. Details and data attribution are in settings rather than a persistent warning banner.
- Only supported actions are shown: message writes, match results, local preference updates/reset and existing reads. No fake notification, voice, attachment, account-edit or message-delete controls are added.

## Checks

```sh
npm run build
npm test -- src/lib src/features src/components
npx playwright install --no-shell chromium
npm run test:e2e
```

The browser checks start the mock dev server and the already-built production preview. They cover history boundaries, identity/mode isolation, sends, matches/rank refresh, run disconnect/recovery, EXPLAIN ID precision, themes, settings, motion preferences, mobile controls, invalid deep links and production failure without a gateway. They do not prove real database integration, security review or load gates.

Regenerate committed contract types after reviewing an OpenAPI change:

```sh
npm run generate:types
```

The gateway contract is bundled before type generation to resolve its cross-file references. Generated declarations do not establish implementation review or live-service acceptance.
