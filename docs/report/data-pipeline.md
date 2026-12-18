---
owner: JC (takeover implementation), Jerico (report integration)
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Data pipeline

This chapter supplies the missing report input from [issue #57](https://github.com/aidantiu/DBMS-Larp/issues/57).
JC implemented this takeover at the user's request. It distinguishes the deployed
synthetic fallback from the new local real-data candidate. On checked main
`c6cdd43`, this chapter was absent and no independent human review of PR #55
was recorded on GitHub, despite issue #57 being closed.

This follow-up builds on Aidan's importer in PR #81 and adds the report, Redis
bootstrap/audit and k6 export. The independent PR #79 importer is preserved there
for auditability and is not merged here. All source counts, exclusions, CSV hashes
and local full-volume measurements below belong to that independently validated
candidate. The original PR #81 used different filtering, identity and generation
rules. Specifically, that original importer did not filter on Oracle's `datacompleteness` field and
falls back to `name:<handle>` without a Leaguepedia crosswalk when player IDs are
missing. The independent candidate required complete source rows and stable IDs
or an unambiguous cached page identity. These are distinct cohorts and identity
policies, not interchangeable evidence. The hardening follow-up now addresses
these gaps and records its own verification below; earlier database/Redis and
post-bloat measurements still belong to the independent candidate.

## Deployed benchmark dataset

[PR #61](https://github.com/aidantiu/DBMS-Larp/pull/61), authored by Aidan, explicitly
delivered an **entirely synthetic fallback** on Host A. Its description records
500,000 matches, approximately 3.60 million live messages after deletion, 33.1%
dead tuples in `messages_raw`, and a saved A0 physical baseline. Those are the
operator's reported observations; several table figures came from estimated
statistics and should not be treated as exact source counts.

That PR explicitly excluded Oracle's Elixir/Leaguepedia import and Redis sync.
Therefore the existing Host A results must be described as synthetic unless a
later operator export identifies a replacement dataset. The candidate below
does not retroactively change any benchmark result or physical baseline.

## Real source snapshot and exclusions

The [source manifest](../../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json) pins each file's bytes and
SHA-256. Raw downloads are cached outside Git. The public 2024 Oracle's Elixir
CSV came from the Drive folder linked by its official downloads page; its MD5
also matched the provider's file metadata. Leaguepedia's public Cargo API supplied
bounded player, tournament and roster exports, plus siteinfo rights evidence.
Each export contains at most 500 rows and is not a complete Leaguepedia dump.

[Attribution and terms](../../data/ATTRIBUTION.md) credit Oracle's Elixir /
Tim Sevenhuysen and Leaguepedia contributors. The project's Oracle usage is
non-commercial; no broader redistribution licence was verified. Leaguepedia's
cached siteinfo reports CC BY-SA 3.0. Source/licensing acceptance still needs the
designated owner's review before release. No Riot API or credentials are used.

The importer read **122,580 rows** covering **10,215 games**, ignoring **20,430
team aggregate rows**. It accepted **8,619 games**, **2,837 stable players**,
**455 source teams**, and **49 leagues**, from **2024-01-05T14:08:39Z** through
**2024-12-08T09:03:13Z**. There are **4,425 player/league memberships and ratings**.
Source teams are reporting identities; the application schema has no team table.

| Excluded games | Reason |
| --- | --- |
| 1,388 | Source marked the game incomplete |
| 207 | A player lacked a stable ID and an unambiguous cached Leaguepedia fallback |
| 1 | Invalid team arrangement or winner |
| **1,596** | **Total excluded; no synthetic repair of source gaps** |

Oracle player IDs are authoritative. Display names never establish identity.
The Leaguepedia player cache offers an unambiguous page-name fallback, but no
fallback was used by these accepted games. No accepted stable player had multiple
handles in this snapshot. Public handles are used; raw personal names are not
copied into application rows. The [pipeline README](../../seeder/README.md)
specifies validation, ordering, ID namespaces and deterministic name shortening.

## Elo replay

Within each league, games replay chronologically, breaking timestamp ties by
namespaced source game ID. Every new player starts at 1,500. The shared
[`api/elo`](../../api/elo/elo.go) uses K=32, expected outcome from the two
five-player team averages, and rounded equal/opposite changes for the teams.
Real-game results determine the winner. Raw and normalized match records preserve
each participant's before/after rating; final ratings populate both representations.

A separate state map and exponential reference formula checked **all 8,619
games**, with zero discrepancies. Seed 42 also selected a deterministic
**1,000-game** reference sample; its SHA-256 is in the dataset audit. Repeating the
real import produced identical SHA-256 values for all eleven CSV files. Registration
times describe source registration and are not claimed as upstream publication dates.

## Candidate volumes and provenance

The full local mixed candidate reaches the planned entity volumes before bloat:

| Entity | Real | Synthetic | Total |
| --- | ---: | ---: | ---: |
| Users | 2,837 | 97,163 | 100,000 |
| Servers | 49 | 951 | 1,000 |
| Matches | 8,619 | 491,381 | 500,000 |
| Memberships / ratings | 4,425 | 800,271 | 804,696 |
| Messages | 0 | 4,000,000 | 4,000,000 |

The match split is **1.7238% real / 98.2762% synthetic**. Every match has ten
participants, giving **5,000,000 match-player rows**. The count of physical rows
across both representations exceeds the shorthand “5M-row dataset.”
The [local candidate evidence](../../results/jc-pipeline-2026-12-19/README.md)
contains both dataset manifests and the importer/loader/bootstrap test record.
Full local loading and post-bloat validation passed. Exact live messages after
400,615 mirrored deletions are **3,599,385**; the raw-message dead-tuple estimate
is **33.26%**. The measured local database size is **3,894,056,627 bytes**.
Per-table heap/index sizes and the full SQL/Redis audit are in that evidence bundle.
These are local candidate measurements and do not replace Host A observations.

During validation, Aidan opened [PR #81](https://github.com/aidantiu/DBMS-Larp/pull/81)
with a separate importer. Its stated status is not yet loaded on Host A. Its
original filtering/identity rules differed. The hardening follow-up has its own
CSV hashes and full verification; the earlier load/bloat evidence must not be
assigned to it. The independent implementation and source hashes remain pinned
in PR #79 for auditability.

Users, servers, matches and ratings have explicit synthetic flags. Generated
matches additionally use `source='synthetic'` and a NULL source game ID; real
matches use `source='oracles_elixir'` and a namespaced source ID. The schema has no
synthetic flag on messages, channels, memberships or match players. All messages,
including professional-match summaries, are generated. Other dependent-row
provenance follows the owning server/match. Do not claim every physical table
contains an `is_synthetic` column.

Composition keeps real and generated communities in disjoint ID namespaces, so
generated matches cannot alter professional ratings. The imported calendar sets
the generated time range. The independent candidate retained PR #61's parametric
model. Its SQL/Redis/post-bloat evidence therefore does not establish empirical
synthetic calibration. The following candidate supplies that implementation.

## Hardened empirical candidate

The [design](../design/data-calibration.md) and
[full-size evidence](../../results/jc-calibration-2026-12-19/README.md) document
the hardening follow-up to PR #81. Stable Oracle IDs are authoritative; optional
cached Leaguepedia page identities must be unambiguous. Complete source games
require ten distinct players, valid roles, teams, winner, timestamp and duration.
The game namespace uses the source season year independently of the calendar
window: 354 accepted games have different season and calendar years. Rejecting
those legitimate boundary records would incorrectly reduce the real cohort.

The corrected importer accepts the same 8,619 source games as the independent
candidate, proven by complete source-key set comparison. Its exclusion precedence
counts 1,391 incomplete, 204 missing stable IDs and one invalid role/team game;
three multiply-invalid games changed reason category, not acceptance. It emits
2,837 real players, 455 source teams and 49 leagues, with no page fallback needed.

Synthetic expansion samples chronological real league histories, weighted by
source game count among histories that fit a community. It maps source players
injectively, copies observed rosters/outcomes/durations and replays shared Elo.
Ratings are never injected or reset on member reuse. Every generated match is
labelled synthetic with a NULL source-game ID; calibration references live in raw
JSON. The no-Oracle seed remains byte-identical across all eleven CSVs in a
controlled same-seed comparison.

The new full-size CSVs contain 100,000 users, 1,000 servers, 500,000 matches,
5,000,000 participants, 804,696 memberships/ratings and four million messages.
The real/synthetic split remains 8,619 / 491,381. An independent streaming verifier
checks every CSV reference, paired row, all 500,000 Elo updates and all 491,381
generated calibration references/block mappings. All checks passed.

Observed duration CDF distance is 0.00761; source/generated medians are 1,850 /
1,854 seconds. Active-membership rating standard deviations are 85.93 / 89.02.
There are 566,981 inactive generated memberships at 1,500, so the all-membership
rating spread is narrower. Streak distributions and block counts are retained
in `CALIBRATION.json`; truncated blocks and member reuse prevent claiming exact
marginal fit. These are descriptive comparisons, not a representativeness test.
The corrected empirical candidate has been generated and fully CSV-verified;
it has not been loaded/bloated or deployed on Host A.

## Loading, bloat and split queries

The independent candidate's transactional loader, archived in PR #79, loaded a
verified dataset into an empty bootstrapped A0 database, checked paired values and
committed atomically. Its bloat stage then ran separately. The current canonical
path is Aidan's `seeder/load.sh`, which requires an empty target and includes
bootstrap, paired COPY, ledger, bloat and validation. Never reuse an existing
benchmark baseline as that target.
[ADR-0022](../adr/0022-seeded-bloat-for-mode-1.md) updates about 35% of messages,
deletes about 10%, and replays raw ratings in three update passes. Logical message
edits/deletes are mirrored in normalized tables; raw tables receive ANALYZE only,
while normalized tables receive VACUUM (ANALYZE). Pre-bloat CSV hashes must not be
presented as post-bloat table hashes or row counts.

Operators should record exact provenance counts separately from estimated dead
tuple statistics:

```sql
SELECT source, is_synthetic, count(*) FROM matches GROUP BY 1, 2;
SELECT is_synthetic, count(*) FROM users GROUP BY 1;
SELECT is_synthetic, count(*) FROM servers GROUP BY 1;
SELECT is_synthetic, count(*) FROM player_ratings GROUP BY 1;
SELECT count(*) FROM messages;
SELECT relname, n_live_tup, n_dead_tup,
       100.0 * n_dead_tup / NULLIF(n_live_tup + n_dead_tup, 0) AS dead_pct
FROM pg_stat_user_tables WHERE relname LIKE '%_raw';
```

Record the dataset manifest, source commit, PostgreSQL version, COPY/bloat timings,
relation sizes, physical A0 snapshot ID and validation output with every benchmark
bundle. [PR #77](https://github.com/aidantiu/DBMS-Larp/pull/77) supplies JC's full-seed
plan auditor/export handoff; actual Host A EXPLAIN and migration evidence still
comes from Aidan for [issue #20](https://github.com/aidantiu/DBMS-Larp/issues/20).
Export fresh k6 IDs from `seeder/k6-data.sql` for each loaded candidate. It selects
up to 20 servers by their hottest channel and includes actual server members.
Set `K6_DATA` to that JSON; the currently committed full-seed IDs belong to Aidan's
earlier dataset and must not be reused against different generated IDs.

## Redis and remaining acceptance

`seeder redis-sync --quiescent` rebuilds standalone Redis rank sets from a single
PostgreSQL snapshot. It stages expiring sets, validates them and publishes in one
atomic script. Rank keys, 20-digit padded member IDs and MMR scores follow the
accepted numeric tie-break. Unit and PostgreSQL integration tests check bootstrap
values, failure recovery and preservation of unrelated keys. Writers must remain
stopped for the rebuild. This does not enable Daniel's Mode 3 or implement its
outbox/reconciler/online consistency checker.

No independent human approval of [PR #55](https://github.com/aidantiu/DBMS-Larp/pull/55)
is recorded on GitHub: the recorded Copilot response was a quota failure, not an approval.
JC authored that PR and cannot supply an independent approval for his own work.
Its [published evidence](../../results/jc-docker-2026-12-18/README.md) records
40 SQL checks, a 10,000-match burst and 64 API tests with no skipped tests; it is
fixture integration evidence, not evidence of a real source import.

Before calling the original data-pipeline role fully accepted: review these source
terms and implementation, review the implemented empirical calibration, obtain an
independent PR #55 review, and have Aidan explicitly choose whether to deploy this
candidate and capture a new physical baseline. Until then, report local candidate
validation separately from deployed benchmark measurements.
