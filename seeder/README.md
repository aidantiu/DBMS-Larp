# Data pipeline and Redis handoff

This follow-up builds on Aidan's [Oracle importer PR #81](https://github.com/aidantiu/DBMS-Larp/pull/81).
It adds the missing report, Redis bootstrap/audit, k6 export and dedicated seeder CI.
The independent importer from [PR #79](https://github.com/aidantiu/DBMS-Larp/pull/79)
is retained there as auditable evidence and is not merged into this implementation.
Design: [data-pipeline role](../docs/roles/04-data-pipeline-ethan.md),
[ADR-0008](../docs/adr/0008-real-data-with-synthetic-expansion.md),
[ADR-0010](../docs/adr/0010-drop-riot-api.md) and
[ADR-0022](../docs/adr/0022-seeded-bloat-for-mode-1.md).

## Generate, load and export IDs

Build with Go 1.27 in `seeder/`: `go build -o seeder .`. Run the executable from
the repository root, with cached Oracle yearly CSVs acquired once from the
[official downloads page](https://oracleselixir.com/tools/downloads).

```sh
seeder/oracle-manifest.sh
seeder/seeder gen --seed 42 --out /data/seed --oracle data/raw/2024_LoL_esports_match_data_from_OraclesElixir.csv
# Aidan operates Host A; load.sh requires an EMPTY target database.
seeder/load.sh /data/seed
# DATABASE_URL privately names the same loaded database.
psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -f seeder/k6-data.sql > /data/k6-candidate.json
```

`gen` without `--oracle` remains the entirely synthetic fallback. Import/generation
never fetches data. `load.sh` bootstraps both representations, COPYs paired CSVs,
adds the replay ledger, applies the bloat script and validates equality. Never
point it at an existing benchmark baseline. Aidan selects any new deployed seed
and captures a new physical baseline; this follow-up makes no Host A changes.

The k6 export selects up to 20 servers by hottest channel, orders channels by
activity, and includes up to 100 actual members each. Eligible servers have at
least ten members; match-results channels are included when present. IDs are JSON
strings. Set `K6_DATA` to this export only against its originating dataset.
The committed `loadtest/k6/data/full-seed.json` belongs to the earlier Host A seed.

## Redis bootstrap and independent audit

```sh
# Keep API/rating writers stopped throughout both commands.
# Set DATABASE_URL and REDIS_URL (or REDIS_ADDR=host:port, as the API uses) privately.
seeder/seeder redis-sync --quiescent
# From seeder/, using the same private environment:
go run ./tools/check-redis
```

Bootstrap reads one repeatable-read PostgreSQL snapshot of `player_ratings`, ordered
by server/user. It builds expiring staging sorted sets, validates all of them and
atomically renames them in a Lua script. Rank keys are `rank:{server_id}`, scores
are MMR and members are decimal IDs padded to 20 digits. Equal scores therefore
sort by numeric user ID descending under ZREVRANK, including IDs above 2^53.
Obsolete canonical rank sets are removed; unrelated keys are preserved. Staging
failure leaves existing live sets unchanged; staging expires after one hour and
is cleaned up on normal error paths. The output includes SQL counts and SHA-256.

The read-only audit checks every SQL row's ZSCORE and ZREVRANK, per-server
cardinality and extra canonical rank sets. Expected ranks use independent SQL
`row_number()` ordered by MMR descending, then numeric user ID descending.
Keep writers stopped until it completes. This is an offline bootstrap/audit,
not an online reconciler. Atomic publication can briefly block Redis on a large
dataset. Standalone Redis is required; Redis Cluster is not supported. These tools
do not enable Mode 3, its outbox/reconciler or Daniel's runtime consistency gate.

## Evidence and validation

[The independent local candidate](../results/jc-pipeline-2026-12-19/README.md)
contains 8,619 real games and a fully validated mixed dataset. It was produced by
the separately pinned PR #79 implementation. Its filtering, namespaces, membership
model and CSV hashes differ from `gen --oracle` in PR #81. Do not assign those
counts or IDs to another generation run. Its [source manifest](../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json)
pins the independent Oracle/Leaguepedia cache; Aidan's `oracle-manifest.sh` records
the canonical generation's own inputs in `data/raw/MANIFEST.json`.

Run `go vet ./...` and `go test ./...` from `seeder/`. Set `TEST_DATABASE_URL` to
a disposable PostgreSQL server with database-creation privileges. The integration
test creates/drops its own database, bootstraps the approved schema and checks
SQL-to-Redis scores, numeric ranks, stale/unrelated keys and k6 membership. Unit
tests cover staged publication, failures, expiry and IDs above JavaScript's safe
integer limit. Dedicated CI supplies PostgreSQL 17.12 and Linux race detection.
No real source downloads are needed in CI.

Source/licensing approval, an independent recorded review of JC-authored #55,
and empirical synthetic game-length/streak/rating-spread calibration remain owner
acceptance items. See the [report chapter](../docs/report/data-pipeline.md).
