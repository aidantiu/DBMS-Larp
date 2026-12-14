---
owner: Aidan (approves), Jerico (curates)
status: Accepted
spec_version: 2
last_updated: 2026-12-14
id: ADR-0022
title: "Mode 1 tables start bloated, and step A1b removes the bloat"
date: 2026-12-14
author: Aidan
approver: Aidan
spec_section: docs/00-high-level-spec.md#ablation-ladder
---

# ADR-0022: Mode 1 tables start bloated, and step A1b removes the bloat

## Planned

Both schemas are loaded fresh with `COPY` and vacuumed. Bloat only builds during Match Burst.

## Actual

The denormalized `*_raw` tables are bloated on purpose before any measured run, like a production database that ran for months without maintenance. A new ablation step, A1b, removes the bloat so its cost is measured on its own.

## Why it drifted

A freshly loaded table is perfectly packed, which flatters Mode 1. Without A1b, the bloat would disappear silently at A6 (fresh 3NF tables) and its cost would be credited to normalization.

## Decision

- `db/0nf_slow.sql` (JC) sets `autovacuum_enabled = false` on every `*_raw` table.
- `seeder bloat --seed 42` (Ethan) runs after loading, deterministic:
  - updates about 1,000,000 `messages_raw` rows (edited content, longer text) in batches of 1,000;
  - replays every match as row-by-row `player_stats_raw` MMR updates instead of setting final values;
  - deletes about 10% of `messages_raw` rows (deleted messages).
  - Then `ANALYZE` only, no `VACUUM`.
- Aidan records `n_dead_tup`, `n_live_tup` and `pg_total_relation_size` per table in `results/infra/` before the first run. Target: at least 30% dead tuples in `messages_raw`.
- Step A1b (after A1): `VACUUM FULL` on the `*_raw` tables, then autovacuum back on with the spec's settings. A2 to A5 run on clean tables.
- Bloat is snapshotted once (`pg_dump -Fc` of the bloated state to `/data`) so every Mode 1 run restores the same bloat instead of re-running the seeder.

## Consequences

Mode 1 gets slower and more realistic, A1b adds one step (about 25 minutes) to the overnight run, and the report can say how much was bloat versus schema. The bloat snapshot uses space on `/data` (64 GiB is enough). Role files 03 and 04 change.

## Evidence

None yet; bloat statistics recorded Tuesday 15 December.
