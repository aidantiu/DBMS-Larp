---
owner: Jerico
status: Accepted
spec_version: 2
last_updated: 2026-12-17
---

# Working agreements

## The architecture-first gate

No application code merges before its design is written down and approved. This covers `api/`, `seeder/`, `web/`, `loadtest/runner/` and SQL in `db/`. A pull request that skips the gate is not merged ([ADR-0018](../adr/0018-architecture-first-gate.md)).

Before you open a pull request with application code, check that all four exist:

1. The component's place in [the high-level spec](../00-high-level-spec.md), with an ADR for any difference.
2. The interface your code implements (API contract, schema or message format), reviewed by the roles that consume it.
3. A filled-in **Low-level design** section in your role file.
4. Sign-off from the approver for the change area.

Link these in the pull request. Spikes and throwaway experiments stay on branches. Mocks for the frontend come from the approved API contract only.

## Branches and pull requests

One protected `main`, short-lived branches, no `dev` branch. Full rules: [Branching](../00-high-level-spec.md#branching).

| Rule | Detail |
| --- | --- |
| Branch name | `feat/<role>-<thing>`, `docs/<thing>` or `fix/<thing>`, for example `feat/daniel-rank-query` |
| Lifetime | Under a day, one change per branch |
| Pull request | Required, with 1 approval and passing `lint` and `links` checks |
| Merge | Squash only. No force-push to `main`. |
| After merge | Aidan deploys to Host A and tags the benchmark commit `bench/<step>` |
| Freeze | `freeze` branch is cut from `main` on Thursday 17 December. Fixes only after that. |

Commit messages follow the existing history: `type(scope): summary (#PR)`, for example `docs: add full high-level architecture diagram (#5)`.

### Who approves

| Change area | Approver |
| --- | --- |
| Architecture, infrastructure, targets | Aidan |
| Schema, indexes, SQL | JC |
| Scope, timeline, priorities | Joshua |
| Auth, secrets, anything network-exposed | Xian |
| Data sources and licensing | Ethan |
| Docs structure | Jerico |

### Database changes

| Change | Before rollout |
| --- | --- |
| Any migration | Test it and its reverse locally. Every ablation file has a matching `<STEP>.down.sql`. |
| Large index build | Measure build time, free space and write delays on a full-size local copy |
| Schema change | Compatible with both API versions, with a reverse migration and a verified backup |
| A1b table rewrite | `VACUUM FULL` needs a maintenance window and disk space |

Migration files manage their own transactions, because `run-step.sh` runs them as-is.

## ADRs

An Architecture Decision Record is required when the build differs from the spec. Merge it in the same pull request as the change.

**Required for:** a schema or index difference, an endpoint added or changed, a target number changed, a technology swapped, a data source or licensing change, a scope move between Must, Should and Could, or a change to an ablation step. Bug fixes and refactors that keep specified behavior need none.

1. Copy the template from the [ADR log](../adr/README.md#template) into `docs/adr/NNNN-short-title.md` with status `Proposed`. Use the next 4-digit number.
2. Have the approver for that area review it.
3. On merge the status becomes `Accepted`, and the affected spec section gets a line like `> Drift: ADR-0012 (one-line summary)`.
4. ADRs are never deleted. A reversed decision is marked `Superseded by ADR-XXXX`.

## Evidence rules

- Performance claims link to a file in `results/` or a saved `EXPLAIN (ANALYZE, BUFFERS)` plan.
- Compare plans on **buffers and plan shape**, not only milliseconds. Laptop timings are noisy.
- A faster query must return the **same rows in the same order** as the one it replaces.
- Every named API query resolves through `db/queries/manifest.json` to its step's `<name>__<variant>.sql` and matching `.args` sample. The samples hold one line of trusted operator-authored SQL literals for evidence capture; API values are driver-bound ([ADR-0029](../adr/0029-sql-delivery-and-reproducible-ablation.md)).

## Secrets

You need no real secrets. Your laptop runs its own Postgres and Redis with the defaults from `.env.example`.

1. Every variable is listed in a committed `.env.example` with a safe local default. Real values never enter git, chat, Drive or screenshots.
2. If you think you need a real secret, ask Aidan. It arrives as a one-view expiring link.
3. If one leaks, tell Aidan at once. He rotates it and restarts the affected containers.

Check before every commit that `git status` shows no `.env`, `.pgdata/`, `*.tfstate` or `*.tfvars`.

## Host A rules

- Do not stop, resize, rebuild or SSH into Host A. Aidan deploys by pulling `main` ([Host A on Azure](../00-high-level-spec.md#host-a-on-azure)).
- Host A is deallocated nightly from 02:00 to 09:00 Hong Kong time, except Thursday night ([ADR-0024](../adr/0024-host-a-nightly-shutdown.md)). Don't expect it to be up overnight.
- A benchmark run is invalid if the Pi passes 80% CPU or k6 reports any `dropped_iterations`. Avoid running heavy work on Aidan's laptop during a run.

## Docs

CI runs `markdownlint` and an offline link check on every pull request, and both must pass. To check locally before you push:

```sh
npx markdownlint-cli2 "**/*.md"
```

Each doc starts with front matter: `owner`, `status`, `spec_version`, `last_updated`. Link to spec sections by heading anchor instead of copying text.

## Daily rhythm

- Keep your role file's task checklist current.
- Flag blockers early. If your work depends on someone's interface that isn't approved yet, ask the owner or Joshua the same day.
- Check the day's exit criteria in [Scope and build sequence](../00-high-level-spec.md#scope-and-build-sequence).
