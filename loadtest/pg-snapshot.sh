#!/usr/bin/env bash
# Host-side helper; run only by Aidan through run-step.sh, never by the API.
# Entire cold PostgreSQL cluster, including WAL/transaction status, not pg_dump.
set -euo pipefail
umask 077
(( EUID == 0 )) || { echo 'run this fixed-path host helper through sudo -n' >&2; exit 1; }
ACTION=${1:?capture|restore|discard}; NAME=${2:?snapshot name}; PG_CONTAINER=${3:-dbms-sut-postgres-1}
[[ $NAME =~ ^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$ ]] || { echo 'invalid snapshot name' >&2; exit 1; }
[[ $PG_CONTAINER =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || exit 1
ROOT=/data/dbms-snapshots
DATA=/data/pgdata
SNAP="$ROOT/$NAME"
mkdir -p "$ROOT"
[[ $(realpath "$ROOT") == /data/dbms-snapshots && ! -L $DATA && ! -L $SNAP ]] || exit 1
exec 9>"$ROOT/.lock"
flock -n 9 || { echo 'snapshot operation already active' >&2; exit 1; }
if [[ $ACTION == discard ]]; then
  [[ $NAME == prepared-* && $(realpath -m "$SNAP") == "$ROOT/$NAME" ]] || exit 1
  rm -rf -- "$SNAP"
  exit 0
fi
[[ $ACTION == capture || $ACTION == restore ]] || exit 1
MOUNT=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Source}}{{end}}{{end}}' "$PG_CONTAINER")
[[ $(realpath "$MOUNT") == "$DATA" ]] || { echo 'expected bind mount /data/pgdata; refusing another data directory' >&2; exit 1; }
IMAGE=$(docker inspect -f '{{.Image}}' "$PG_CONTAINER")
CONFIG=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/etc/postgresql/postgresql.conf"}}{{.Source}}{{end}}{{end}}' "$PG_CONTAINER")
[[ -f $CONFIG ]] || { echo 'expected mounted PostgreSQL configuration is missing' >&2; exit 1; }
CONFIG_HASH=$(sha256sum "$CONFIG" | awk '{print $1}')
NEEDED=$(du -sk "$DATA" | awk '{print $1}')
AVAILABLE=$(df -Pk /data | awk 'NR==2 {print $4}')
(( AVAILABLE > NEEDED + NEEDED / 10 )) || { echo 'not enough free space for another whole-cluster copy' >&2; exit 1; }
psql_container() { docker exec -i "$PG_CONTAINER" sh -c 'exec psql -X -q -tA -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }
if [[ $ACTION == capture ]]; then
  [[ ! -e $SNAP ]] || { echo 'snapshot already exists; refusing overwrite' >&2; exit 1; }
  STEP=$(printf "SELECT step FROM ablation_state WHERE NOT dirty;\n" | psql_container)
  [[ $STEP =~ ^A(0|1|1b|2|3|4|5|6|7|8|8b|10|11)$ ]] || { echo 'missing/dirty/unsupported schema state' >&2; exit 1; }
  [[ $NAME != baseline || $STEP == A0 ]] || { echo 'baseline must be A0' >&2; exit 1; }
else
  [[ -f $SNAP/cluster.tar && -f $SNAP/cluster.sha256 && $(cat "$SNAP/image") == "$IMAGE" && $(cat "$SNAP/config_hash") == "$CONFIG_HASH" ]] || { echo 'missing snapshot or image/configuration mismatch' >&2; exit 1; }
  (cd "$SNAP" && sha256sum -c cluster.sha256)
fi
API_CONTAINER=${PG_CONTAINER%-postgres-1}-go-api-1
API_RUNNING=$(docker inspect -f '{{.State.Running}}' "$API_CONTAINER" 2>/dev/null || true)
STOPPED=0
STAGE="$DATA.restore"
PREVIOUS="$DATA.previous"
cleanup() {
  local status=$?
  if (( STOPPED )); then
    # On failure before the stage was installed, put the previous cluster back.
    if [[ ! -d $DATA && -d $PREVIOUS ]]; then mv -- "$PREVIOUS" "$DATA"; fi
    if [[ -d $DATA ]]; then
      docker start "$PG_CONTAINER" >/dev/null || true
      if [[ $API_RUNNING == true ]]; then docker start "$API_CONTAINER" >/dev/null || true; fi
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
# Even a failed stop can leave a container stopped; cleanup must attempt recovery.
STOPPED=1
[[ $API_RUNNING != true ]] || docker stop -t 30 "$API_CONTAINER" >/dev/null
docker stop -t 60 "$PG_CONTAINER" >/dev/null
if [[ $ACTION == capture ]]; then
  mkdir "$SNAP"
  tar -C "$DATA" -cpf "$SNAP/cluster.tar" .
  (cd "$SNAP" && sha256sum cluster.tar > cluster.sha256)
  printf '%s\n' "$IMAGE" > "$SNAP/image"
  printf '%s\n' "$CONFIG_HASH" > "$SNAP/config_hash"
  printf '%s\n' "$STEP" > "$SNAP/step"
  cp "$DATA/PG_VERSION" "$SNAP/PG_VERSION"
else
  [[ $(cat "$DATA/PG_VERSION") == "$(cat "$SNAP/PG_VERSION")" && ! -e $STAGE && ! -L $PREVIOUS ]] || exit 1
  mkdir "$STAGE"
  tar -C "$STAGE" -xpf "$SNAP/cluster.tar"
  [[ -f $STAGE/PG_VERSION ]] || exit 1
  # Both paths are fixed siblings of the verified /data/pgdata mount.
  [[ $(realpath -m "$PREVIOUS") == /data/pgdata.previous ]] || exit 1
  rm -rf -- "$PREVIOUS"
  mv -- "$DATA" "$PREVIOUS"
  mv -- "$STAGE" "$DATA"
fi
docker start "$PG_CONTAINER" >/dev/null
for (( i=0; i<60; i++ )); do
  if docker exec "$PG_CONTAINER" pg_isready -q; then break; fi
  sleep 1
done
docker exec "$PG_CONTAINER" pg_isready -q
[[ $API_RUNNING != true ]] || docker start "$API_CONTAINER" >/dev/null
STOPPED=0
if [[ $ACTION == restore ]]; then
  ACTUAL=$(printf 'SELECT step FROM ablation_state WHERE NOT dirty;\n' | psql_container)
  [[ $ACTUAL == "$(cat "$SNAP/step")" ]] || { echo 'restored state mismatch' >&2; exit 1; }
fi
echo "$ACTION $NAME complete" >&2
