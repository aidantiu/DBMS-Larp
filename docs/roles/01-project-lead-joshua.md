---
owner: Joshua
status: Accepted
spec_version: 2
last_updated: 2026-12-19
---

# 01 Project lead: Joshua

Project lead, manager, fullstack

## Mission

Keep eight people building the right things in the right order, and own the React frontend that turns the benchmark work into a demo.

## Reads first

[Key decisions](../00-high-level-spec.md#key-decisions), [Team and roles](../00-high-level-spec.md#team-and-roles), [Load targets](../00-high-level-spec.md#load-targets), [Scope and build sequence](../00-high-level-spec.md#scope-and-build-sequence), and [Execution modes](../00-high-level-spec.md#execution-modes) in [`00-high-level-spec.md`](../00-high-level-spec.md).

## Deliverables

| Deliverable | Phase | Done when |
| --- | --- | --- |
| Project board and milestone plan | 1 | Every Must item has an owner, a phase and an issue |
| API contract `api/openapi.yaml` | 3 | James Russel, Daniel and Xian have each signed off on their endpoints |
| Minimal `/admin` console | 6 | Mode switch, load-test trigger with live RPS and p95, plan inspector work against Host A |
| `/app` client | 6 | Feed, rank badges, history scroll, leaderboard drawer and Simulate Match work in Modes 1 and 2; Mode 3, guild-search UI and Jump to Oldest remain Should scope (ADR-0011) |
| Demo build and run-through | 6 | Two full rehearsals with Jerico's demo script |

## Interfaces

- **Needs:** endpoints from James Russel and Daniel; `Server-Timing` and identity from Xian; k6 runner API and Grafana dashboard links from Aidan; the demo script from Jerico.
- **Provides:** priorities and scope calls; the OpenAPI contract; the frontend.

## Low-level design: frontend

- React + Vite + Tailwind, TypeScript strict mode. TanStack Query for server state; no global store unless one is needed.
- Routes: `/app/servers/:serverId/channels/:channelId` and `/admin`.
- An `apiFetch` wrapper sets `X-DB-Mode` and `X-User-Id` on every request and parses `Server-Timing` into a per-request timing badge.
- All IDs stay strings end to end. Never `Number(id)`.
- `/app` parts: server rail, channel sidebar, profile dock (rank and MMR), message feed with rank badges, Jump to Oldest button, guild search, right drawer (members by rank tier or top-100 leaderboard), Simulate Match modal.
- `/admin` parts: mode and step switcher with live p95, load-test panel (presets from [Load targets](../00-high-level-spec.md#load-targets)) streaming from the k6 runner, plan inspector showing two EXPLAIN plans side by side, links to the Grafana dashboards (embeds cut, ADR-0011).
- Credits footer for Oracle's Elixir and Leaguepedia (see Data rules).

### API contract review

The [OpenAPI contract](../../api/openapi.yaml) covers messaging, matches, server ranks, the EXPLAIN sandbox and the laptop runner. The scoped reviews and the separate frontend owner waiver are recorded below. Aidan [accepted ADR-0027](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7838789433) for gateway implementation on Xian's existing scoped comment. This is not a separate detailed Xian review or Host A deployment acceptance:

| Reviewer | Area | Approval |
| --- | --- | --- |
| James Russel | Messaging envelopes, pagination, search and committed writes | Approved in [#40](https://github.com/aidantiu/DBMS-Larp/issues/40#issuecomment-7732644729) |
| Daniel | Match payloads, idempotency, exact ranks and leaderboards | Scoped approval in [#41](https://github.com/aidantiu/DBMS-Larp/issues/41#issuecomment-7777620704); Joshua accepted the 409 policy in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7831430104) |
| Xian | Demo identity, timing, EXPLAIN, HMAC and replay protection | One-line sign-off comment in [#42](https://github.com/aidantiu/DBMS-Larp/issues/42#issuecomment-7775213063); no separate detailed gateway review claimed |
| Aidan | Architecture, runner interoperability and gateway placement | Approved in [PR #30](https://github.com/aidantiu/DBMS-Larp/pull/30)/[#32](https://github.com/aidantiu/DBMS-Larp/pull/32); explicitly accepted gateway implementation in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11#issuecomment-7838789433) |

Validate both drafts with `npx --yes @redocly/cli@2.91.0 lint api/openapi.yaml api/frontend-gateway.openapi.yaml --config .redocly.yaml`; the `openapi` workflow runs that same command. No application code or generated frontend mocks are authorized by a passing schema check. Application response details require review; the runner section documents existing code, not a new implementation.

[ADR-0026](../adr/0026-runner-signing-contract.md) records the runner's implemented three-header nonce/replay cutover. [Accepted ADR-0027](../adr/0027-frontend-operator-gateway.md#gateway-decision-requested) records the explicit decision; the [Go gateway](../../gateway/README.md) implements its browser session, fixed proxy and signing/streaming boundary. The runner HMAC key must never enter a frontend bundle.

### Proposed frontend interfaces

- Resolve the operator-selected existing user through `GET /me`, then page `GET /me/servers` and use the existing channel-list route. Empty lists and invalid deep links remain real empty/error states; no hardcoded identity or invented server is substituted.
- Scope frontend query state by user and mode as well as server/channel/cursor. Select modes through explicit `X-DB-Mode` headers, not a new process-global toggle. Changing a selection does not apply migrations or resubmit a write.
- Serve the operator demo from a loopback Go gateway on Aidan's laptop. Its [browser-facing contract](../../api/frontend-gateway.openapi.yaml) requires an operator session and CSRF header for every dynamic proxy request, including fetch-based SSE.
- Keep upstream HMAC signing and nonce replay protection server-side. The gateway does not enter k6's direct benchmark path; label its streamed p95 as client-side and preserve the Go API's own timing headers.
- The frontend and API endpoints are merged in PRs #44, #47 and #48. The gateway design is accepted and its Go implementation has separate review and real-service acceptance cases under ADR-0027; mock UI success does not complete live integration.

## Project management

- Daily cadence until 19 December: a 15-minute standup at 09:00, and an end-of-day check against the exit checks in [Day-by-day plan](../00-high-level-spec.md#day-by-day-plan).
- Definition of done: merged to `main`, tests pass in CI, role file updated, ADR added if the change drifts from the spec.
- The frontend is built against mocks generated from `openapi.yaml` from Tuesday and wired to the real API on Thursday (ADR-0011).
- Delivery package selected on 14 December for 19 December: report, deck, live demo and fallback recording. Jerico records the fallback on Friday after rehearsal 1. Instructor-specific submission requirements still need confirmation.

### Scope priorities and staged handoffs

- **Must:** Modes 1 and 2, the active ablation ladder through A11, the real-data seed, timing and EXPLAIN, minimal admin, core app, report and presentation. Include A1b and A8b; skip A9 under [ADR-0019](../adr/0019-host-a-azure-d4as-v5.md).
- **Should:** Mode 3/A12/A13, guild-search UI and Jump to Oldest. They must not delay Must work or become required acceptance criteria for Modes 1 and 2 ([ADR-0011](../adr/0011-scope-cut-for-deadline.md)). Guild search still belongs to the measured API workload even when its UI is deferred.
- **Cut:** reactions, presence, chat SSE, embedded Grafana and managed Postgres. Runner metric SSE is not the cut chat-delivery feature.
- Benchmark acceptance uses [ADR-0030](../adr/0030-slo-p95-200-p99-400.md), which amends ADR-0025 to server p95 < 200 ms and p99 < 400 ms; throughput, errors and generator-validity requirements remain unchanged. If an exit check fails, cut Should work in the documented order and record each actual cut; retain the measured-knee fallback rather than inventing a passing result.

Staged handoffs, not circular whole-issue completion dependencies:

1. JC's reviewed schema draft and Daniel's shared Elo function unblock Ethan's seed work; JC and Ethan complete load/vacuum/size evidence together.
2. Approved interfaces, Xian's platform and JC's named queries unblock API slices; Daniel's rank-service contract feeds James Russel's page assembly.
3. Scoped owner comments are recorded in #40, #41 and #42. Aidan separately waived the frontend merge hold on 17 December 2026 (ADR-0028), and PR #44 is merged. Aidan subsequently accepted ADR-0027 on Xian's existing scoped comment; the gateway merged in PR #69. This does not claim a separate detailed Xian security review or Host A acceptance.
4. Seeded API modes plus Daniel's scenarios unblock Aidan's integrated load runs and Thursday's gate. A script or handler stub alone is not integration evidence.
5. Draft report chapters and approved frontend work run in parallel. Real API wiring and measured results feed the freeze, report, two rehearsals and delivery.

The priority audit preserves current issue assignments and milestones. Issue #29 still has Phase 1 in its title/body but no GitHub milestone; that existing unset assignment is not silently restored.

### Delivery tracking

Six [phase milestones](https://github.com/aidantiu/DBMS-Larp/milestones) and twenty [Must issues](https://github.com/aidantiu/DBMS-Larp/issues?q=is%3Aissue%20label%3Apriority%3Amust) record the required scope, named role owners, target dates and acceptance criteria. The [canonical delivery board](https://github.com/users/aidantiu/projects/5) preserves current issue assignees, owner labels and milestone assignments. The 15 December priority audit confirmed all twenty role/phase assignments and removed stale account-mapping warnings; it did not restore unset metadata.

Joshua's issues:

| Work | Issue |
| --- | --- |
| Board, milestones and Must ownership | [#10](https://github.com/aidantiu/DBMS-Larp/issues/10) |
| Contract draft and real endpoint-owner sign-offs | [#11](https://github.com/aidantiu/DBMS-Larp/issues/11) |
| Minimal admin console | [#22](https://github.com/aidantiu/DBMS-Larp/issues/22) |
| App feed, rank badges and leaderboard | [#23](https://github.com/aidantiu/DBMS-Larp/issues/23) |
| Integration, freeze, rehearsals and delivery | [#27](https://github.com/aidantiu/DBMS-Larp/issues/27) |

The [Aidan-owned delivery board](https://github.com/users/aidantiu/projects/5) is linked in the repository's Projects tab, and `JoshuaHM-p4` has project-admin access. On 15 December, Joshua copied and verified all twenty Must issues plus the completed access prerequisite [#31](https://github.com/aidantiu/DBMS-Larp/issues/31), preserving issue identities and recorded statuses. The [old Joshua-owned board](https://github.com/users/JoshuaHM-p4/projects/1) is closed with its history retained.

[Planning issue #10](https://github.com/aidantiu/DBMS-Larp/issues/10) is complete after the board transfer and scope/dependency audit. [Issue #11](https://github.com/aidantiu/DBMS-Larp/issues/11) records Aidan's completed gateway design decision, distinct from the endpoint-owner comments and earlier frontend waiver. Frontend PR #44, endpoint PRs #47/#48, gateway PR #69 and redesign PR #73 are merged. [Admin acceptance #22](https://github.com/aidantiu/DBMS-Larp/issues/22) and [workspace acceptance #23](https://github.com/aidantiu/DBMS-Larp/issues/23) distinguish local SQL-fixture checks from Host A deployment. The deployed integration/gate review, an identified freeze revision, both rehearsals with Jerico and delivery evidence remain explicit requirements of #27; automated smoke tests do not stand in for those events.

### Team daily plan

| Person | Mon 14 | Tue 15 | Wed 16 | Thu 17 | Fri 18 | Sat 19 |
| --- | --- | --- | --- | --- | --- | --- |
| Joshua | Board, `openapi.yaml` draft | Contract sign-offs; `/admin` on mocks | `/app` feed, badges, leaderboard on mocks | Wire to real API; gate review | Freeze 12:00; rehearsal 1 | Rehearsal 2; deliver |
| Aidan | Both compose files, Prometheus, Grafana | Seed with Ethan; k6 runner | Run script, dashboards, first runs | Gate runs; overnight ablation | Results table; ADR sweep | Demo environment on standby |
| JC | Both schema files | Load, vacuum; named queries | Ablation migrations A2 to A11; bucket trigger | EXPLAIN evidence | EXPLAIN analysis for the report | Report review |
| Ethan | Fetch raw data; normalize | Elo replay, expansion, messages, load | Seed fixes; real-data counts | Redis bootstrap | Data chapter input | Report review |
| James Russel | Endpoints against the schema draft | Read endpoints A0 to A6 | A7 to A11; micro-batch writer | `singleflight` and cache | Fixes until freeze | Demo support |
| Daniel | Test harness; shared Elo package | Leaderboard endpoints; SQL `RankService` | Match ingestion; k6 scenarios; equivalence tests | Gate report; Redis ranks and outbox | Consistency checks; fixes | Demo support |
| Xian | CI security checks; `.env.example`; API skeleton and middleware | Snowflake IDs; identity; mode resolution | `/explain` sandbox; HMAC signing | Threat model; security review | Review the freeze branch | Demo support |
| Jerico | Convert spec to Markdown | Progress note; report outline | Report chapters 1 to 3 | Charts from first results | Report and deck; rehearsal 1 | Rehearsal 2; deliver |

## Azure account

Aidan owns the Azure subscription that pays for Host A ([ADR-0019](../adr/0019-host-a-azure-d4as-v5.md)); the tasks are in [02 System architect](02-system-architect-aidan.md#azure-account-aidan). Only Aidan has a shell on Host A; if Aidan is offline, deploys and benchmark runs wait for him.

## Tasks by phase

- [x] Mon 14 Dec: board, issues per role, `openapi.yaml` draft
  - [x] Six phase milestones and twenty Must issues, each with an explicit owner and acceptance criteria
  - [x] Required Aidan-owned Projects board linked and populated; 21 transferred items and statuses verified on 15 December
  - [x] OpenAPI contract written with a repeatable schema-validation check; scoped review evidence is linked above
- [x] Tue 15 Dec work completed through PR #44 (merged 17 December): endpoint review records and `/admin` scaffold on explicit development fixtures; gateway acceptance remains separate
- [x] Wed 16 Dec work completed through PR #44 (merged 17 December): `/app` feed, rank badges and leaderboard drawer on explicit development fixtures
- [ ] Thu 17 Dec: wire the frontend to the real API; gate review with Aidan and Daniel
- [ ] Fri 18 Dec: feature freeze at 12:00; rehearsal 1
- [ ] Sat 19 Dec: rehearsal 2; deliver

## Risks and open questions

- Five working days is tight. If Wednesday's exit check fails, cut Mode 3 first, then guild search and Jump to Oldest in `/app`. Each cut needs an ADR.
- If the Phase 4 gate fails on Thursday, ship with the measured knee (the 70% rule in [Load targets](../00-high-level-spec.md#load-targets)) instead of tuning further.
