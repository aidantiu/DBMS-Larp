#!/usr/bin/env bash
# Loads seeder CSVs into an EMPTY Host A database: bootstrap (A0), COPY both
# representations, bloat, then validate and report sizes and dead tuples.
# Usage on Host A: seeder/load.sh /data/seed
set -euo pipefail

dir=${1:?usage: seeder/load.sh CSV_DIR}
pg=${PG_CONTAINER:-dbms-sut-postgres-1}
root=$(cd "$(dirname "$0")/.." && pwd)

psql() { docker exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-dbms}" -d "${POSTGRES_DB:-dbms}" "$@"; }

copy() {
  local t=$1 cols=$2 start=$SECONDS
  psql -c "COPY $t($cols) FROM STDIN WITH (FORMAT csv)" < "$dir/$t.csv"
  echo "COPY $t: $((SECONDS - start))s" >&2
}

docker exec "$pg" rm -rf /tmp/db /tmp/seeder
docker cp "$root/db" "$pg:/tmp/db"
docker cp "$root/seeder/bloat.sql" "$pg:/tmp/seeder-bloat.sql"

psql -f /tmp/db/bootstrap.sql

copy users id,name,is_synthetic
copy servers id,name,is_synthetic
copy server_members server_id,user_id,joined_at
copy channels id,server_id,name,category
copy messages channel_id,id,author_id,content,created_at
copy matches id,server_id,idempotency_key,created_at,is_synthetic,source,source_game_id
copy match_players match_id,user_id,team,mmr_before,mmr_after
copy player_ratings server_id,user_id,mmr,is_synthetic
copy messages_raw channel_id,id,server_id,author_id,channel_name,server_name,author_name,content,created_at
copy player_stats_raw server_id,user_id,server_name,user_name,mmr,is_synthetic
copy matches_raw id,server_id,server_name,idempotency_key,created_at,is_synthetic,source,source_game_id,raw
# Historical results in the shared ledger, so match_replay works on seeded keys.
psql -c "INSERT INTO match_ingestions (idempotency_key, request, result, created_at)
  SELECT idempotency_key, '{}', jsonb_build_object('id', id::text), created_at FROM matches"

start=$SECONDS
psql -f /tmp/seeder-bloat.sql
echo "bloat: $((SECONDS - start))s" >&2

psql -P pager=off -f /tmp/db/validate-seed.sql
psql -P pager=off -c "SELECT relname, n_live_tup, n_dead_tup,
  round(100.0 * n_dead_tup / nullif(n_live_tup + n_dead_tup, 0), 1) AS dead_pct
  FROM pg_stat_user_tables WHERE relname LIKE '%_raw' ORDER BY relname"
