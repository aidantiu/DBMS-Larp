---
owner: Joshua
status: Accepted
spec_version: 2
last_updated: 2026-12-14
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
| `/app` client | 6 | Rank badges, history scroll, search, leaderboard drawer and Simulate Match work in all three modes |
| Demo build and run-through | 6 | Two full rehearsals with Jerico's demo script |

## Interfaces

- **Needs:** endpoints from James Russel and Daniel; `Server-Timing` and identity from Xian; k6 runner API and Grafana embeds from Aidan; the demo script from Jerico.
- **Provides:** priorities and scope calls; the OpenAPI contract; the frontend.

## Low-level design: frontend

- React + Vite + Tailwind, TypeScript strict mode. TanStack Query for server state; no global store unless one is needed.
- Routes: `/app/servers/:serverId/channels/:channelId` and `/admin`.
- An `apiFetch` wrapper sets `X-DB-Mode` and `X-User-Id` on every request and parses `Server-Timing` into a per-request timing badge.
- All IDs stay strings end to end. Never `Number(id)`.
- `/app` parts: server rail, channel sidebar, profile dock (rank and MMR), message feed with rank badges, Jump to Oldest button, guild search, right drawer (members by rank tier or top-100 leaderboard), Simulate Match modal.
- `/admin` parts: mode and step switcher with live p95, load-test panel (presets from [Load targets](../00-high-level-spec.md#load-targets)) streaming from the k6 runner, plan inspector showing two EXPLAIN plans side by side, links to the Grafana dashboards (embeds cut, ADR-0011).
- Credits footer for Oracle's Elixir and Leaguepedia (see Data rules).

## Project management

- Daily cadence until 19 December: a 15-minute standup at 09:00, and an end-of-day check against the exit checks in [Day-by-day plan](../00-high-level-spec.md#day-by-day-plan).
- Definition of done: merged to `main`, tests pass in CI, role file updated, ADR added if the change drifts from the spec.
- The frontend is built against mocks generated from `openapi.yaml` from Tuesday and wired to the real API on Thursday (ADR-0011).
- Delivery package selected on 14 December for 19 December: report, deck, live demo and fallback recording. Jerico records the fallback on Friday after rehearsal 1. Instructor-specific submission requirements still need confirmation.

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

## DigitalOcean account: Joshua Mistal

Joshua Mistal owns the DigitalOcean account that pays for Host A. Tasks 1 to 5 are due **Monday 14 Dec by 12:00**, so Aidan can create Host A that afternoon. Host A then runs continuously until task 7 on Saturday.

> **Delete Host A right after delivery on Saturday (task 7).** A droplet bills until it is deleted, even when powered off. At about $6 per day it is cheap for this week but would keep draining the credit afterwards.

| # | Task | Hand to |
| --- | --- | --- |
| 1 | Claim the GitHub Student Developer Pack and redeem the DigitalOcean credit ($200 for one year). Add the card or PayPal account that sign-up asks for. |  |
| 2 | Create a project named `dbms-capstone` and invite Aidan to the team as a member. Region: `sgp1` (Singapore). | Aidan |
| 3 | Turn on billing alerts at $25 and $50. The week should cost about $36, so the $50 alert means something extra is running. |  |
| 4 | Create an operator API token (read and write, expiring 31 Dec 2026). Send it to Aidan directly, never in the group chat or the repo. | Aidan |
| 5 | Add Aidan's and your own SSH public keys to the account. |  |
| 6 | Once a day, open the billing page: only the `host-a` droplet should be listed, at about $6 per day. | Team chat if anything else appears |
| 7 | Saturday 19 Dec, after delivery: run `infra/do/teardown.sh`, delete any leftover snapshots or volumes, revoke the token, and confirm nothing is billing. |  |

Joshua is also the backup operator if Aidan is offline.

## Tasks by phase

- [ ] Mon 14 Dec: DigitalOcean account tasks 1 to 5 by 12:00; board, issues per role, `openapi.yaml` draft
- [ ] Tue 15 Dec: API contract sign-offs; `/admin` scaffold on mocks
- [ ] Wed 16 Dec: `/app` feed, rank badges and leaderboard drawer on mocks
- [ ] Thu 17 Dec: wire the frontend to the real API; gate review with Aidan and Daniel
- [ ] Fri 18 Dec: feature freeze at 12:00; rehearsal 1
- [ ] Sat 19 Dec: rehearsal 2; deliver; delete Host A with infra/do/teardown.sh (task 7)

## Risks and open questions

- Five working days is tight. If Wednesday's exit check fails, cut Mode 3 first, then guild search and Jump to Oldest in `/app`. Each cut needs an ADR.
- If the Phase 4 gate fails on Thursday, ship with the measured knee (the 70% rule in [Load targets](../00-high-level-spec.md#load-targets)) instead of tuning further.
