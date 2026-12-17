# Draft frontend

React `/app` workspace and `/admin` console on an unmerged draft branch. The proposed frontend-only exception, ADR-0028, is reviewed separately in [docs-only PR #49](https://github.com/aidantiu/DBMS-Larp/pull/49); it is not approved by this implementation. This branch does **not** approve merge, deployment, the operator gateway or security protocol. James Russel approved messaging/discovery in [#40](https://github.com/aidantiu/DBMS-Larp/issues/40#issuecomment-7732644729). Daniel's match/rank sign-off in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11)/[#41](https://github.com/aidantiu/DBMS-Larp/issues/41) and Xian's identity/security approval in [#42](https://github.com/aidantiu/DBMS-Larp/issues/42) remain required.

## Run the explicit mock workspace

Use Node 22.12 or newer.

```sh
cd web
npm ci
npm run dev:mock
```

Open <http://127.0.0.1:5173>. Choose the Faker or Chovy fixture. Faker can view both synthetic servers; Chovy can view only LEC. All Snowflake IDs remain decimal strings.

- `/app`: servers/channels, ranked messages, older history, committed sends, leaderboard and two-team match simulation. Mode 1 and A0–A2 (including A1b) use OFFSET; Mode 2/3 and A3 onward use keyset cursors. Search and Jump to Oldest remain optional, unimplemented UI.
- `/admin`: load preset/ladder/hold form, run observation/reconnection/status recovery and two-mode EXPLAIN comparison. Copy the observed run ID to recover it after leaving the console; `?run=` also restores observation on remount. Stopping observation does not cancel the runner.
- The mock runs in compressed time without k6. Metrics, plans and fixed ±16 rating deltas are **synthetic, not benchmark evidence**. Mock data resets on page reload. Match retry keys/payloads are retained in session storage by user/server until resolved or explicitly discarded; a retry does not silently become a new match.
- Mock EXPLAIN names remain provisional. Daniel selected HTTP 409 with no changes applied for same-key/different-payload reuse in [PR #47](https://github.com/aidantiu/DBMS-Larp/pull/47); that change is not yet merged, and the fixture is not an endpoint-owner sign-off. The real server must enforce its allowlist and idempotency semantics.

Only `npm run dev:mock` enables the development worker. `npm run dev` has no mock fallback: it requires a same-origin operator gateway for `/session`, `/api/*` and `/runner/*`, which this branch does not implement. Production builds do not start mocks or include the mock worker. No browser HMAC key is configured.

For an optional read-only Grafana link, put `VITE_GRAFANA_URL=https://your-dashboard.example` in untracked `web/.env.local` and restart Vite. No dashboard is embedded. Do not put credentials or signing keys in any `VITE_` variable.

## Appearance and controls

- Open the profile gear for **User settings**. **Ctrl+Shift+D** toggles the hidden **DBMS controls**, including request mode and links to the workspace/benchmark console. The workspace has no separate lab header.
- Appearance offers **Light, Dark, Night and Onyx**, plus 14/16/18px message text. Preferences survive reloads; **Reset preferences** clears only this app's saved appearance settings. Palettes are inspired by [Discord's appearance options](https://support.discord.com/hc/en-us/articles/207260127-How-to-Change-Discord-Color-Themes-and-Customize-Appearance-Settings); Night is this app's deeper cool-toned preset.
- Accessibility controls **200ms motion**. Turning animations off, or enabling system reduced motion, removes movement and skips the match preview's artificial delay.
- **Play match** can shuffle a local-demo lineup and preview the draw before sending. Preview progress is not real match progress. Only a committed server response updates ranks; ambiguous requests retain the same retry key and payload. Against a real gateway, enter completed results explicitly—no browser-generated real-game outcome.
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

The gateway draft is bundled before type generation to resolve its cross-file references. The generated declarations are not a contract approval.
