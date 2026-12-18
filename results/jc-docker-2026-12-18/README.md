---
owner: JC
status: Proposed
spec_version: 2
last_updated: 2026-12-18
---

# JC Docker and merged integration validation

This record validates merged main at `6d702707a2a8c26aaa0e7a8bca88b20b1152e72a`, including PRs #47, #48, #50, #52 and #54. It supersedes the outstanding fixture-integration findings in the [16 December review](../../docs/reviews/2026-12-16-jc-sql-integration.md#resolution-on-merged-main). Full-seed acceptance and measured benchmark conclusions remain pending.

**Result:** all 40 SQL checks and the 10,000-match burst passed; `go vet ./...` and all 64 API tests passed with zero skipped tests. Three packages have no test files; their package-level `skip` events are recorded separately. Temporary test databases/schemas were removed and the container remained healthy without an out-of-memory termination.

## Runtime and evidence

Docker Desktop's Linux engine has 4 CPUs and 4,108,902,400 bytes of memory available. The PostgreSQL image is `postgres:17.12-alpine`, with a verified 2.5-CPU quota, 512 MiB memory limit and 512 MiB combined memory/swap limit. The dedicated local container publishes PostgreSQL only on `127.0.0.1:55433`. Tests use Windows Node/Go clients against that Linux database, not an entirely Linux client environment.

| Artifact | Contents |
| --- | --- |
| [validation.json](validation.json) | Tested commit, runtime versions, image ID, limits, result summary and cleanup status |
| [sql-validation.json](sql-validation.json) | All SQL check names and the 10,000-match burst result |
| [api-tests.json](api-tests.json) | Package and individual test/subtest outcomes, without raw application logs |
| [previous-run-2026-12-17.json](previous-run-2026-12-17.json) | Original Docker validation of `b3f9eeb`, published unchanged for provenance |

The 17 December run checked 40 SQL cases and the EXPLAIN endpoint before the remaining API integrations were synchronized locally. It must not be presented as testing the later merged implementation. The 18 December run checks current main and all API packages; native race detection is not claimed. Linux race coverage runs separately in API CI. Cache unit tests use embedded miniredis; Redis rank/bootstrap acceptance is outside this run.

## Integration checks

| Boundary | Existing regression coverage exercised |
| --- | --- |
| OFFSET pages and cursor history | `TestMessagingOffsetPagesAdvance`, `TestMessagingStepsReturnSameHistory`, `TestMessagingLatestAndOldest` |
| Live ranks and explicit failures | `TestRankEquivalence`, `TestMessagingRankFailuresAreNotRankZero` |
| A0/A6/A10 writer equivalence | `TestMessagingWritersAreRejectedAlike` checks durable valid writes and rejection of invalid writers |
| COPY isolation and shutdown | `TestMessagingBatchIsolatesBadRows`, `TestMessagingShutdownFlushesQueuedWrites`, `TestMessagingConcurrentMixedWriters` |
| Match ingestion and retries | `TestMatchIngestion`, `TestMatchBurst` (200 parallel matches per A0/A6/A11 plus same-key retries) |
| EXPLAIN guard and rollback | `TestPostgres`, `TestRatingWritePlansRespectPhysicalA11`, `TestRatingWritersAreInLockSet` |
| Schema, query and bucket correctness | Registry resolution, every applicable query/step, 10,000-match burst, reverse ladder and final initializer in the SQL suite |

Source inspection also confirms messaging uses the shared connection provider: fresh connections at A0 and pooling from A1 onward. This preserves the intended connection-management ablation; it is not a measurement of its benefit.

## Reproduce

Use the [documented local Compose setup](../../db/README.md#entrypoints-and-loading), a dedicated local data directory and a localhost-only port override. Preserve the ignored `.env` credentials. No database volume should be reset to run these tests.

Configure `PSQL`, `PGHOST`, `PGPORT`, `PGUSER` and `PGPASSWORD` privately for that server, with PostgreSQL database-creation privileges. Set `TEST_DATABASE_URL` and `EXPLAIN_TEST_DATABASE_URL` to the same local server's `postgres` database. From the repository root:

```powershell
node db/tools/registry.mjs
$env:SQL_EVIDENCE_DIR='.local/docker-validation/sql'
node db/tools/test.mjs
Push-Location api
go vet ./...
go test -json -count=1 -p 1 ./...
Pop-Location
```

The SQL suite creates/drops `jc_sql_test_*` databases; API integration tests use their own `daniel_it_*` databases and EXPLAIN tests use owned schemas. Package serialization avoids competing test packages on the small local server; it does not serialize the concurrency scenarios inside tests. The large generated plan bundle and raw JSON test log remain ignored local artifacts. No credentials or database files are published.

## Remaining acceptance

This is synthetic fixture correctness evidence. Ethan's approved paired seed/provenance/IDs, full-seed sizes and bloat, physical baseline restore, full-size A6/A8 timings, throughput/latency gates and partition/bucket cost conclusions remain pending. Aidan owns Host A operations; its amended policy is off by default. Issues #13/#20 remain open, and the deep-history exercise still needs peer acceptance. Jerico's final measured analysis depends on the real runs.

Subsequent 18 December update: Aidan loaded the full-size synthetic fallback in #61 and closed #13. #20 can proceed once the actual run bundles are shared. The [current handoff](../../docs/reviews/2026-12-18-full-seed-evidence-handoff.md) records that change; this directory preserves the earlier fixture run and its original scope.
