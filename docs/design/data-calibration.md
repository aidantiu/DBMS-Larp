---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Source identity and empirical expansion

Implements the existing [data-pipeline design](../roles/04-data-pipeline-ethan.md)
and [ADR-0008](../adr/0008-real-data-with-synthetic-expansion.md). Aidan reviews
implementation/source-policy acceptance before merge; this document does not
change a deployed dataset or benchmark baseline.

## Source acceptance

Require complete Oracle player rows, ten distinct stable players, one of each
role per side, consistent game timestamp, duration, teams and winning side.
Namespace games by league, source season year and source game ID. The timestamp
controls the date window independently: a season can cross a calendar boundary.
Use calendar year only when no source-year column exists. Reject malformed CSV widths
and duplicate headers. Count excluded games by reason rather than repairing them.

Oracle player IDs are authoritative. Optional cached Leaguepedia Players JSON
maps public handles to canonical pages only when unambiguous. A missing Oracle
ID can use that page; a known Oracle ID for the same unambiguous page reuses the
existing identity. Conflicting crosswalks exclude fallback games. Never identify
a person by display name alone. Latest public handles resolve timestamp ties
deterministically; truncate display names by Unicode characters with a hash suffix.
No network fetch occurs during generation.

## Joint empirical bootstrap

Build a pool of accepted real league histories, retaining chronological games,
source player identities, team results, duration and shared-Elo trajectories.
For each synthetic community, sample a league block that fits its membership,
weighted by source game count. Map source players injectively onto community
members and replay the block chronologically, carrying real outcomes, rosters
and game lengths. Prefer unused members when starting subsequent blocks; if
membership is exhausted, reuse members without resetting or inventing ratings.
If no whole league fits, sample an observed ten-player game as a one-game block.

All generated ratings still start at 1,500 and change only through shared Elo.
An initially unrated mapped cohort reproduces the source block's rating
trajectory exactly. Truncated blocks, reused members and differing match/member
density change the final marginal distribution; report these effects rather than
claim exact population fit. Within a full block, the source player/team outcome
sequences and win/loss streaks are retained. This samples joint empirical
histories instead of independent game-length/streak/rating scalar draws.

Keep every generated match marked synthetic with a NULL source-game ID. Its raw
JSON may record a calibration reference and duration; these are provenance, not
additional real matches. The synthetic calendar and every RNG choice stay seeded.
Without Oracle input, retain the original entirely synthetic generator unchanged.
An explicit uncalibrated option supports controlled comparison.

## Evidence

Write deterministic calibration metadata with source file SHA-256, exclusions,
game-length and player/team streak distributions, source rating quantiles,
synthetic active/inactive rating summaries and block/reuse/fallback counts.
Tests verify known source trajectories, streaks, duration copying, disjoint
participants, replay consistency, determinism and unchanged synthetic fallback.
Full-size generation supplies measured marginal comparisons; those are local
generator validation, not a Host A load/performance gate. The
[full-size evidence](../../results/jc-calibration-2026-12-19/README.md) records
all 500,000 independent Elo replays, 491,381 source-block checks and unchanged
no-Oracle CSV output, plus the observed differences in marginal distributions.
