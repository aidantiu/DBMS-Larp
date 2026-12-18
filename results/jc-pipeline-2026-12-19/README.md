---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-19
---

# Local data-pipeline takeover evidence

This candidate adds real source import and Redis bootstrap to main `c6cdd43`.
It does not identify the deployed Host A dataset and is not a benchmark result.
The [report chapter](../../docs/report/data-pipeline.md) describes exclusions,
provenance, attribution and remaining acceptance gaps.

This bundle belongs to the independently validated implementation at
[`3ff3a07`](https://github.com/aidantiu/DBMS-Larp/commit/3ff3a0753465f41f425f5900ddf0d3249f2654ce)
in PR #79. That importer is archived there, not merged into the follow-up based
on Aidan's PR #81. Do not assign these CSV hashes, counts or timings to `gen
--oracle` from another implementation. The Redis bootstrap/auditor source is
carried forward unchanged; current follow-up tests are reported in its own CI.

| Artifact | Meaning |
| --- | --- |
| [real-DATASET.json](real-DATASET.json) | 8,619 real games, 2,837 players, 455 source teams, 49 leagues; independent replay audit and all real CSV hashes |
| [DATASET.json](DATASET.json) | Full composed CSV candidate: 100k users, 1k servers, 500k matches, 4M generated messages, 5M match-player rows; pre-bloat hashes |
| [tests.json](tests.json) | Vet result, named native test/subtest outcomes, no skipped tests, repeat-import result and tested Go source hashes |
| [database-validation.json](database-validation.json) | Exact post-bloat counts, paired-validation pass, estimated raw bloat, database size and temporary-setting cleanup |
| [relations.json](relations.json) | Heap/index/total bytes and estimated live/dead rows for each table |
| [redis-validation.json](redis-validation.json) | All 804,696 SQL scores/ranks checked against Redis, zero mismatches; changed-score rejection probe |
| [k6-data.json](k6-data.json) | Twenty eligible servers and actual member/channel IDs from this candidate only |
| [runtime.json](runtime.json) | Sanitized local image/resource limits; not Host A |
| [ci.json](ci.json) | Eight successful checks on implementation commit `3ff3a07`, including Linux race tests |
| [SOURCE_MANIFEST.json](SOURCE_MANIFEST.json) | Exact independent Oracle/Leaguepedia source provenance; separate from PR #81's generated manifest |
| [handoff-tests.json](handoff-tests.json) | Six passing tests and vet/vulnerability checks on the clean follow-up based on importer `09e0f39` |
| [handoff-redis-validation.json](handoff-redis-validation.json) | Compiled clean-follow-up CLI rerun against all 804,696 ratings; zero score/rank mismatches |

Full paired load and post-bloat validation passed: **500,000 matches, 5,000,000
match players, 804,696 ratings and 3,599,385 live messages**. The raw-message
dead-tuple estimate is **33.26%**, above the 30% target. Raw-rating dead tuples
are estimated at **74.76%**. Database size was **3,894,056,627 bytes**.
The two representations each updated 1,401,393 messages and deleted 400,615.
Live/dead statistics remain estimates; exact counts are recorded separately.

Local load, including CSV verification and paired comparisons, took 1,891.379 s;
bloat/maintenance took 741.406 s. These Windows/Docker bind-mount observations
are not Host A timings. The initial loader used the original settings. Post-bloat
validation used 32 MB sort memory, zero parallel query workers and a temporary
container-local sort tablespace. All overrides were reset and the tablespace was
dropped; no permanent application data was stored there.

Redis rebuild took 19.895 s; auditing every score and SQL-ordered rank took
11.301 s, with zero mismatches. A deliberately changed score was rejected by the
auditor, then restored and checked. This is offline bootstrap evidence, not a
Mode 3 runtime gate. The local PostgreSQL and Redis containers had no OOM kill.

The consolidated follow-up's compiled bootstrap was subsequently rerun on the
same existing candidate, followed by a complete audit: 804,696 ratings, 1,000
servers, zero mismatches. That rerun validates the carried-forward Redis code;
it is not a claim that PR #81's generator produced this dataset.

The real import was repeated into a new directory: all eleven CSV hashes were
identical. Every accepted game passed the independent Elo reference; its seeded
sample contains 1,000 games. Fabricated-fixture tests cover invalid source games,
ambiguous handles and tampering. PostgreSQL 17.12 integration tests cover paired
COPY, transaction rollback on late failure, populated-database refusal, the replay
ledger and SQL-to-Redis bootstrap. Redis unit tests exercise atomic publication,
stale-key removal, unrelated-key preservation and numeric ties above 2^53.

Windows-native tests do not claim race-detector coverage. The seeder workflow runs
the same suite with `-race` on Linux and a pinned PostgreSQL service. No real
downloads are needed in CI. The full-volume CSVs/raw caches stay ignored locally.

Reproduce this historical candidate with the [pinned pipeline commands](https://github.com/aidantiu/DBMS-Larp/blob/3ff3a0753465f41f425f5900ddf0d3249f2654ce/seeder/README.md) and the exact
[source manifest](SOURCE_MANIFEST.json). Registering the same filenames with
different upstream bytes is rejected; retain the pinned cache for reproducibility.
The generator's statistical calibration and source/licensing review remain open.
