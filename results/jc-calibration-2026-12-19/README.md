---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Hardened source import and empirical expansion

Full-size seed 42 at implementation commit `8622446f024733b43a246d98e6bac63f13a32528`
passed independent streaming verification: all **500,000 Elo replays**, all
**491,381 generated source-block references** and all eleven paired CSV files.
These are pre-bloat local generator results. This candidate has not been loaded
into PostgreSQL, bloated, deployed to Host A or used for benchmark claims.

## Inputs and source identity

[SOURCES.json](SOURCES.json) pins raw Oracle and cached Leaguepedia Players bytes.
Their acquisition/terms/scope are in the earlier
[source manifest](../jc-pipeline-2026-12-19/SOURCE_MANIFEST.json) and
[attribution](../../data/ATTRIBUTION.md). No network fetch occurs during generation.
The cached Players export is bounded to 500 rows; no fallback was needed here.

The hardened importer accepted **8,619 games, 2,837 stable players, 455 source
teams and 49 leagues**. It rejected 1,391 incomplete games, 204 missing stable
IDs and one invalid team/role game. Three games with overlapping defects changed
exclusion category compared with the earlier independent importer; acceptance
did not change. [cohort-comparison.json](cohort-comparison.json) proves complete
source-key set equality, after removing the differing league namespace prefix.
The input has no ambiguous normalized keys.

Games use `league:source-year:gameid`. Source season year and timestamp year are
independent: 354 valid accepted games differ. A regression test covers this
boundary. The timestamp controls the import window; calendar year is only the
namespace fallback when the source-year column is absent. Other regressions cover
incomplete rows, duplicate roles, inconsistent dates/durations, stable identities
across handle changes, Unicode shortening and ambiguous page fallbacks.

## Full-size verification

| Entity | Real | Synthetic | Total |
| --- | ---: | ---: | ---: |
| Users | 2,837 | 97,163 | 100,000 |
| Servers | 49 | 951 | 1,000 |
| Matches | 8,619 | 491,381 | 500,000 |
| Memberships / ratings | 4,425 | 800,271 | 804,696 |
| Messages | 0 | 4,000,000 | 4,000,000 |

There are 5,000,000 match-player rows. Real/synthetic matches are 1.7238% / 98.2762%.
[verification.json](verification.json) records every CSV count/SHA-256 and check
total. The verifier checks references, memberships, provenance, paired fields and
every transition with a separate Elo formula, without calling the shared Elo
implementation. A second pass audits source duration, outcome, block chronology,
injective player mapping and completed/partial block counts against real matches.
Tests demonstrate rejection of corrupted Elo and empirical duration values.

Generation took 90.018 seconds and verification 35.859 seconds locally. These
single-run wall times are observations, not controlled performance results.
The database/Redis/post-bloat measurements in the earlier pipeline bundle and
the local SQL-ablation bundle belong to the **earlier independent candidate**.

## Empirical measurements

Chronological source league blocks supply outcomes, rosters and game lengths
jointly. All ratings begin at 1,500 and follow shared Elo, including member reuse.
Source players map injectively onto generated community members. Generated games
retain synthetic flags and NULL source-game IDs; raw JSON carries calibration
references separately. See [the design](../../docs/design/data-calibration.md).

| Measurement | Source | Generated |
| --- | ---: | ---: |
| Duration observations | 8,619 | 491,381 |
| Duration mean, seconds | 1,889.57 | 1,895.05 |
| Duration median, seconds | 1,850 | 1,854 |
| Duration p05 / p95, seconds | 1,406 / 2,526 | 1,408 / 2,537 |
| Active player/league or player/server memberships | 4,425 | 233,290 |
| Active rating mean | 1,500 | 1,500 |
| Active rating population SD | 85.93 | 89.02 |
| Active rating p05 / p95 | 1,384 / 1,658 | 1,373 / 1,660 |

The descriptive duration maximum CDF gap is **0.0076117**. Of 2,539 blocks started,
1,591 completed and 948 were terminal partial blocks; no one-game fallback was
needed. There were 229 reused-member assignments. The 566,981 inactive generated
memberships remain at 1,500, reducing all-membership population SD to 48.06.
Report active and complete populations separately.

[CALIBRATION.json](CALIBRATION.json) retains complete duration/rating histograms,
player and within-block team win/loss streak histograms, quantiles and terminal
censoring counts. Quantiles use `round(p*(n-1))`; SD is population SD. Terminal
streaks, including block boundaries, are right-censored. Partial histories, reused
members and differing match/member density change marginal distributions. This
is joint empirical resampling with observed differences, not exact marginal fit
or a significance test on independent samples. Model/source acceptance remains
with Aidan; this evidence does not change ADR-0008's accepted requirement.

## Reproduce and review

Using Go 1.27.5 and the pinned cached files, build from the repository root:

```sh
cd seeder
go build -o ../seed-candidate .
go build -o ../verify-candidate ./tools/verify-seed
cd ..
./seed-candidate gen --seed 42 --out /data/new-empty-candidate \
  --oracle /cache/oracle-2024.csv --leaguepedia /cache/leaguepedia-players.json \
  --calibration bootstrap
./verify-candidate --dir /data/new-empty-candidate
```

Output directories must be empty; raw files and full CSVs remain outside Git.
Generation writes deterministic `SOURCES.json` and `CALIBRATION.json` alongside
the CSVs. [tests.json](tests.json) records the final native test/vet/vulnerability
checks, including real PostgreSQL/Redis integration with no skipped tests.
[fallback-comparison.json](fallback-comparison.json) shows all eleven no-Oracle
CSVs remain byte-identical to pre-hardening commit `9034136` at seed 42/scale 0.002.

Merge order is PR #81, PR #82, then this hardening follow-up. Aidan chooses any
fresh Host A load/bloat and new physical baseline. Independent review of
JC-authored PR #55 is still a separate owner action.
