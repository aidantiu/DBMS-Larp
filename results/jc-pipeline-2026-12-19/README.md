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

| Artifact | Meaning |
| --- | --- |
| [real-DATASET.json](real-DATASET.json) | 8,619 real games, 2,837 players, 455 source teams, 49 leagues; independent replay audit and all real CSV hashes |
| [DATASET.json](DATASET.json) | Full composed CSV candidate: 100k users, 1k servers, 500k matches, 4M generated messages, 5M match-player rows; pre-bloat hashes |
| [tests.json](tests.json) | Vet result, named native test/subtest outcomes, no skipped tests, repeat-import result and tested Go source hashes |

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

Reproduce with the [pipeline commands](../../seeder/README.md) and the exact
[source manifest](../../data/raw/MANIFEST.json). Registering the same filenames with
different upstream bytes is rejected; retain the pinned cache for reproducibility.
The generator's statistical calibration and source/licensing review remain open.
