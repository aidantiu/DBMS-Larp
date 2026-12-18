# Reproducible data pipeline

Design: [Ethan's role](../docs/roles/04-data-pipeline-ethan.md),
[ADR-0008](../docs/adr/0008-real-data-with-synthetic-expansion.md),
[ADR-0010](../docs/adr/0010-drop-riot-api.md), and
[ADR-0022](../docs/adr/0022-seeded-bloat-for-mode-1.md).
Implementation and source acceptance require the normal owner review before merge.

## Commands

Build with Go 1.27 from this directory: `go build -o seeder .`.
Paths below are relative to the repository root; run the resulting executable there.

```sh
seeder snapshot --file data/raw/oracle-2024.csv --source oracles_elixir \
  --url 'OFFICIAL_SOURCE_URL' --license-note 'SOURCE_ATTRIBUTION_AND_TERMS'
# Repeat snapshot for each cached Leaguepedia export with --source leaguepedia.
seeder import --raw-dir data/raw --out /data/real-2024 --seed 42
seeder verify --dir /data/real-2024
seeder compose --real-dir /data/real-2024 --out /data/mixed-2024 --seed 42
seeder verify --dir /data/mixed-2024
# Bootstrap a NEW disposable database with psql -f db/bootstrap.sql first.
# DATABASE_URL names that empty database. Never use the benchmark baseline here.
seeder load --dir /data/mixed-2024 --target both
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f seeder/bloat.sql
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/validate-seed.sql
psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -f seeder/k6-data.sql > /data/k6-candidate.json
```

Import and compose refuse an existing output directory. Both produce `DATASET.json`
with counts and SHA-256 for all eleven CSV files. `verify` checks file integrity,
not database equality. `load` verifies the manifest, requires clean A0 and empty
seed tables/ledger, takes exclusive locks with a five-second acquisition timeout,
streams CSV through PostgreSQL COPY, checks paired logical values and commits once.
Any failure rolls back the entire load. Do not edit dataset files during a load.
Bootstrap, loading, bloat and validation are explicit separate stages: the loader
never drops a database, resets a schema, applies ablations or silently creates bloat.

`gen --seed 42 --out DIR [--scale F]` retains Aidan's entirely synthetic fallback.
`compose --scale F` targets scaled totals of 100,000 users, 1,000 servers,
500,000 matches and 4,000,000 messages, including the real rows. The target must
leave room for at least ten synthetic users and one synthetic server/match/message.
Its `.synthetic` staging directory is retained; allow room for both copies.
Neither command changes the deployed Host A seed or existing physical snapshots.
The read-only k6 export selects up to 20 servers by hottest channel, orders their
channels by activity, and includes up to 100 actual members per server. Only
servers with ten or more members are eligible for match traffic. IDs are JSON
strings. Set `K6_DATA` to this export when running against that same dataset;
the committed `loadtest/k6/data/full-seed.json` belongs to the earlier Host A seed.

## Import rules

- Source files are read only from a cache whose basenames, byte counts and SHA-256
  match `MANIFEST.json`. Registration timestamps describe registration, not the
  upstream file's publication time. Snapshot registration does not verify a licence.
- Oracle CSVs must have complete ten-player games, five distinct roles per side,
  distinct players, consistent teams and one winning side. Team aggregate rows
  are ignored. Invalid games are excluded with reason counts; no synthetic repairs.
- Stable Oracle player IDs identify users across names. Missing IDs may fall back
  to an unambiguous handle in the cached Leaguepedia Players export. Ambiguous or
  absent matches are excluded. No fuzzy matching or private names are used.
- Leagues become servers. Team IDs are counted for source reporting; the accepted
  application schema has no team table. Teams are retained as match sides.
- Games sort by UTC start date and namespaced source game ID. Player order is
  Blue then Red, each top/jng/mid/bot/sup. Same-timestamp matches get increasing
  sequences. Imported Snowflake workers 101–105 are disjoint from synthetic 1–5.
  Source timestamps without an offset are interpreted as UTC.
- Real users, servers, matches and ratings carry `is_synthetic=false`; generated
  counterparts carry true. Messages are generated, including real-game summaries.
  The schema has no message, channel, membership or match-player synthetic flag;
  their provenance follows the owning server/match and the dataset manifest.
- Names exceeding 64 Unicode characters get a deterministic shortened display
  name with a hash suffix. Stable identity is independent of display names.
- Elo uses shared `api/elo`: start 1,500, K=32, five-player team averages,
  rounded equal/opposite changes. A separate replay state and exponential formula
  check every game. A seeded hash selects up to 1,000 games and records its digest.
- Leaguepedia tournament/roster exports are cached contextual evidence; they are
  bounded snapshots. They do not provide additional matches or complete player
  coverage. API error JSON is rejected. Oracle IDs remain authoritative.

Synthetic composition currently retains the fallback generator's parametric
membership, activity and outcome model. Its calendar follows the imported range,
but it is **not empirically calibrated** to source game lengths, streaks or rating
spread. That part of ADR-0008 remains an explicit acceptance gap. Do not describe
these generated communities as sampled from measured professional distributions.

## Redis bootstrap

```sh
# Stop all rating/API writers, and set DATABASE_URL and REDIS_URL privately.
seeder redis-sync --quiescent
```

This standalone Redis command reads one repeatable-read PostgreSQL snapshot of
`player_ratings`, ordered by server/user. It builds expiring staging sorted sets,
then validates and atomically renames all of them in one Lua script. Scores are
MMR; members are decimal user IDs padded to 20 characters. Consequently equal
scores sort by numeric user ID descending under ZREVRANK, including IDs above
JavaScript's safe integer limit. Obsolete canonical `rank:{positive_server_id}`
sets are removed; unrelated keys are preserved. Staging failure leaves live ranks
unchanged. Staging expires after an hour and is also cleaned up on normal errors.

The output records server/rating counts and a SHA-256 of ordered SQL ratings.
The operator must keep writers stopped until the command completes; this is a
bootstrap, not an online reconciler. Atomic publication may briefly block Redis
for large datasets. Redis Cluster is not supported. This command does not enable
Mode 3, provide its write/outbox path, or change Daniel's keep/cut decision.

For a subsequent read-only audit, with the same private environment and writers
still stopped, run `go run ./tools/check-redis` from `seeder/`. It compares every
SQL rating with Redis ZSCORE/ZREVRANK, checks per-server cardinality and rejects
extra canonical rank sets. Expected ranks come from SQL `row_number()` ordered by
MMR descending, then numeric user ID descending. Its JSON output is an offline
bootstrap audit, not Mode 3 runtime consistency or performance evidence.

## Validation

`go vet ./...` and `go test ./...` cover deterministic imports, exclusions,
ambiguous aliases, tampered inputs, mixed provenance, numeric Redis ties,
failed publication and preservation of unrelated keys. Set `TEST_DATABASE_URL`
to a disposable PostgreSQL server with database-creation permission for the paired
load/rollback/Redis integration test. It creates and drops its own test database.
CI supplies PostgreSQL 17.12 and runs with the Linux race detector. No source
downloads or real personal data are needed by CI.
