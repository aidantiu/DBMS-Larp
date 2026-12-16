#!/usr/bin/env bash
# Runs one measured ablation step or mode end to end, from Aidan's laptop (ADR-0021).
#
#   loadtest/run-step.sh <A0..A13|A1b|A8b|mode1|mode2|mode3> [options]
#
# For the target step it:
#   1. moves the schema to that step: applies db/migrations/ablation/<STEP>.sql forward (or <STEP>.down.sql
#      backward) for every step between the current one and the target, tracked in ablation_state.
#      Files run as-is with ON_ERROR_STOP and manage their own transactions (VACUUM FULL can't run in one);
#   2. VACUUM (ANALYZE), CHECKPOINT, restarts the Postgres container (clears shared_buffers);
#   3. warms up 60 s at 25% of the first ladder rate through the runner and discards that result;
#   4. runs the rate ladder N times through the k6 runner (results/<step>/<run-id>.json);
#   5. saves Prometheus range snapshots (through Grafana's datasource proxy) and EXPLAIN plans into
#      results/<step>/: every db/queries/<name>.sql that has a db/queries/<name>.args file (one line of SQL
#      literals for $1, $2, ..., e.g. `42, 'gg'`) runs as PREPARE + EXPLAIN (ANALYZE, BUFFERS) EXECUTE.
#
# Options:
#   --preset NAME       k6 script in loadtest/k6/ (default mixed-traffic)
#   --ladder R1,R2,...  RPS per rung (default 100,200,400,600,800,1000)
#   --duration D        hold per rung (default 2m for ablation steps, 5m for modes)
#   --repeats N         ladder repeats (default 1 for ablation steps, 3 for modes; ADR-0012)
#   --dry-run           print the plan and the SQL files, change nothing
#
# Env (from loadtest/.env if present):
#   K6_RUNNER_HMAC_KEY  required; same key as the runner
#   RUNNER_URL          default http://localhost:7070
#   HOST_A              ssh target, default azureuser@host-a
#   PG_CONTAINER        default dbms-sut-postgres-1
#   GRAFANA_URL         default http://100.90.142.25:30300
#   GRAFANA_TOKEN       Grafana service-account token (Viewer); without it, snapshots are skipped
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
[[ -f "$ROOT/loadtest/.env" ]] && set -a && . "$ROOT/loadtest/.env" && set +a

# Ladder order. A9 is skipped (ADR-0019). API-only steps have no migration folder; that is expected.
STEPS=(A0 A1 A1b A2 A3 A4 A5 A6 A7 A8 A8b A10 A11 A12 A13)

RUNNER_URL=${RUNNER_URL:-http://localhost:7070}
HOST_A=${HOST_A:-azureuser@host-a}
PG_CONTAINER=${PG_CONTAINER:-dbms-sut-postgres-1}
GRAFANA_URL=${GRAFANA_URL:-http://100.90.142.25:30300}
MIG_DIR="$ROOT/db/migrations/ablation"
QUERY_DIR="$ROOT/db/queries"

die() { echo "run-step: $*" >&2; exit 1; }
log() { echo "$(date +%H:%M:%S) $*"; }

[[ $# -ge 1 ]] || die "usage: $0 <step|mode1|mode2|mode3> [--preset P] [--ladder R,..] [--duration D] [--repeats N] [--dry-run]"
TARGET_ARG=$1; shift
case "$TARGET_ARG" in
  mode1) STEP=A0;  IS_MODE=1 ;;
  mode2) STEP=A11; IS_MODE=1 ;;
  mode3) STEP=A13; IS_MODE=1 ;;
  *)     STEP=$TARGET_ARG; IS_MODE=0 ;;
esac

PRESET=mixed-traffic
LADDER=100,200,400,600,800,1000
DURATION=""; REPEATS=""; DRY_RUN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --preset)   PRESET=$2; shift 2 ;;
    --ladder)   LADDER=$2; shift 2 ;;
    --duration) DURATION=$2; shift 2 ;;
    --repeats)  REPEATS=$2; shift 2 ;;
    --dry-run)  DRY_RUN=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done
if (( IS_MODE )); then DURATION=${DURATION:-5m}; REPEATS=${REPEATS:-3}; else DURATION=${DURATION:-2m}; REPEATS=${REPEATS:-1}; fi
[[ $LADDER =~ ^[0-9]+(,[0-9]+)*$ ]] || die "--ladder must be comma-separated integers"
[[ $REPEATS =~ ^[1-9][0-9]*$ ]] || die "--repeats must be a positive integer"

index_of() { local i; for i in "${!STEPS[@]}"; do [[ ${STEPS[$i]} == "$1" ]] && { echo "$i"; return; }; done; return 1; }
TARGET_IDX=$(index_of "$STEP") || die "unknown step $STEP (known: ${STEPS[*]})"
LABEL=$TARGET_ARG   # results folder and runner mode_or_step: mode1..3 or the step ID
OUT="$ROOT/results/$LABEL"

# psql on Host A inside the Postgres container; SQL on stdin.
psql_a() { ssh "$HOST_A" "docker exec -i $PG_CONTAINER sh -c 'psql -v ON_ERROR_STOP=1 -X -q -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" $*'"; }

# Read-only: a database without ablation_state is at A0 (freshly loaded 0NF seed).
current_step() {
  if [[ $(echo "SELECT to_regclass('ablation_state') IS NOT NULL;" | psql_a "-tA") == t ]]; then
    echo "SELECT step FROM ablation_state;" | psql_a "-tA"
  else
    echo A0
  fi
}

mig_file() { [[ $2 == up ]] && echo "$MIG_DIR/$1.sql" || echo "$MIG_DIR/$1.down.sql"; }

# Migration plan: forward applies <STEP>.sql of (current, target]; backward applies <STEP>.down.sql of (target, current] in reverse.
plan_migrations() {
  local cur_idx=$1 i
  if (( TARGET_IDX > cur_idx )); then
    for (( i = cur_idx + 1; i <= TARGET_IDX; i++ )); do echo "${STEPS[$i]} up"; done
  else
    for (( i = cur_idx; i > TARGET_IDX; i-- )); do echo "${STEPS[$i]} down"; done
  fi
}

# --- request signing (contract in loadtest/runner/README.md) ---
sign_and_call() { # method path [body]
  local method=$1 path=$2 body=${3:-} ts nonce sig
  ts=$(date +%s)
  nonce=$(openssl rand -hex 16) # 32 lowercase hex chars, fresh per request
  sig=$(printf '%s\n%s\n%s\n%s\n%s' "$ts" "$nonce" "$method" "$path" "$body" | openssl dgst -sha256 -hmac "$K6_RUNNER_HMAC_KEY" -r | cut -d' ' -f1)
  curl -fsS -X "$method" "$RUNNER_URL$path" -H "X-Timestamp: $ts" -H "X-Nonce: $nonce" -H "X-Signature: sha256=$sig" \
    ${body:+-H 'Content-Type: application/json' --data-binary "$body"}
}

run_ladder() { # ladder duration -> prints run id once finished, fails on runner error
  local ladder=$1 duration=$2 body id status
  body=$(jq -cn --arg p "$PRESET" --arg s "$LABEL" --arg d "$duration" --arg l "$ladder" \
    '{preset:$p, mode_or_step:$s, rate_ladder:($l|split(",")|map(tonumber)), duration:$d}')
  id=$(sign_and_call POST /runs "$body" | jq -r .id)
  [[ -n $id && $id != null ]] || die "runner did not return a run id"
  while :; do
    sleep 5
    status=$(sign_and_call GET "/runs/$id" | jq -r .status)
    [[ $status != running ]] && break
  done
  [[ $status == error ]] && die "run $id ended with status error (see results/$LABEL/$id.json)"
  log "run $id: $status" >&2
  echo "$id"
}

# --- run validity (the laptop load generator must not be the limit; ADR-0021) ---
dur_secs() { # Go-style duration (90s, 2m, 1m30s, 1h) -> seconds
  local d=$1 total=0 n
  while [[ $d =~ ^([0-9]+)([hms])(.*)$ ]]; do
    n=${BASH_REMATCH[1]}
    case ${BASH_REMATCH[2]} in h) total=$((total + n * 3600));; m) total=$((total + n * 60));; s) total=$((total + n));; esac
    d=${BASH_REMATCH[3]}
  done
  [[ -z $d ]] || die "cannot parse duration $1"
  echo "$total"
}

# A relayed (DERP) path adds latency and jitter to client-side numbers. The first ping often goes through
# DERP while the direct path is set up, so only the last of 5 pings counts.
check_direct_path() {
  local last
  last=$(tailscale ping -c 5 "${HOST_A#*@}" 2>&1 | tail -n1)
  [[ $last == *"via DERP"* || $last != pong* ]] && die "no direct Tailscale path to Host A ($last); fix the network, then rerun"
  log "path: ${last#pong from }"
}

# Invalid when k6 dropped iterations (the laptop could not keep the arrival rate) or sent under 95% of the
# planned requests (sum of rung RPS x hold). Writes results/<label>/<id>.invalid with the reasons.
# Only checked when the run passed its thresholds: past the knee (status failed, e.g. Mode 1 aborting at
# p95 > 10 s), a slow server also exhausts k6's VUs and stops the run early, so drops are expected there.
validate_run() { # run-id
  local id=$1 f="$OUT/$1.json" planned reqs dropped reasons=() secs status
  [[ -f $f ]] || { log "run $id: no results file"; return 1; }
  status=$(jq -r .status "$f")
  [[ $status == passed ]] || { log "run $id: $status (past the knee), generator checks skipped"; return 0; }
  secs=$(dur_secs "$DURATION")
  planned=$(( $(tr ',' '+' <<<"$LADDER") ))
  planned=$(( planned * secs ))
  reqs=$(jq -r '.summary.metrics.http_reqs.count // 0 | floor' "$f")
  dropped=$(jq -r '.summary.metrics.dropped_iterations.count // 0 | floor' "$f")
  (( dropped > 0 )) && reasons+=("k6 dropped $dropped iterations: the laptop could not keep up")
  (( reqs * 100 < planned * 95 )) && reasons+=("sent $reqs of $planned planned requests (under 95%)")
  if (( ${#reasons[@]} )); then
    printf '%s\n' "${reasons[@]}" > "$OUT/$id.invalid"
    log "run $id INVALID: ${reasons[*]}"
    return 1
  fi
  log "run $id valid: $reqs/$planned requests, 0 dropped"
}

snapshot_prometheus() { # start end
  [[ -n ${GRAFANA_TOKEN:-} ]] || { log "GRAFANA_TOKEN unset: skipping Prometheus snapshots"; return; }
  local start=$1 end=$2 name q c="name=\"$PG_CONTAINER\",cpu=\"total\""
  # name|PromQL, one per line (bash 3.2 on macOS has no associative arrays)
  local queries="api_p95|histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket{job=\"dbms-api\"}[30s])))
api_rps|sum by (route) (rate(http_request_duration_seconds_count{job=\"dbms-api\"}[30s]))
pg_cpu|sum(rate(container_cpu_usage_seconds_total{$c}[30s]))
pg_throttled|sum(rate(container_cpu_cfs_throttled_periods_total{name=\"$PG_CONTAINER\"}[30s])) / clamp_min(sum(rate(container_cpu_cfs_periods_total{name=\"$PG_CONTAINER\"}[30s])), 1)
pg_mem|max(container_memory_working_set_bytes{name=\"$PG_CONTAINER\"})
buffer_hit|sum(rate(pg_stat_database_blks_hit{datname=\"dbms\"}[1m])) / clamp_min(sum(rate(pg_stat_database_blks_hit{datname=\"dbms\"}[1m])) + sum(rate(pg_stat_database_blks_read{datname=\"dbms\"}[1m])), 1)
temp_bytes|sum(rate(pg_stat_database_temp_bytes{datname=\"dbms\"}[1m]))
deadlocks|sum(increase(pg_stat_database_deadlocks{datname=\"dbms\"}[1m]))
locks|sum by (mode) (pg_locks_count{datname=\"dbms\"})
dead_tuples|sum by (relname) (pg_stat_user_tables_n_dead_tup{datname=\"dbms\"})"
  mkdir -p "$OUT/prometheus"
  while IFS='|' read -r name q; do
    curl -fsS -G -H "Authorization: Bearer $GRAFANA_TOKEN" \
      "$GRAFANA_URL/api/datasources/proxy/uid/prometheus/api/v1/query_range" \
      --data-urlencode "query=$q" --data-urlencode "start=$start" --data-urlencode "end=$end" --data-urlencode "step=5" \
      > "$OUT/prometheus/$name-$start.json" || log "snapshot $name failed"
  done <<<"$queries"
}

save_explains() {
  shopt -s nullglob
  local files=("$QUERY_DIR"/*.sql) f name args
  (( ${#files[@]} )) || { log "no db/queries/*.sql yet: skipping EXPLAIN"; return; }
  mkdir -p "$OUT/explain"
  for f in "${files[@]}"; do
    name=$(basename "$f" .sql)
    if [[ -f $QUERY_DIR/$name.args ]]; then
      args=$(tr -d '\n' < "$QUERY_DIR/$name.args")
      # EXPLAIN ANALYZE executes the statement: wrap in a rolled-back transaction so write queries change nothing.
      { printf 'BEGIN;\nPREPARE q AS\n'; sed 's/;[[:space:]]*$//' "$f"; printf ';\nEXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE q(%s);\nROLLBACK;\n' "$args"; } \
        | psql_a "-tA" > "$OUT/explain/$name.json" || { rm -f "$OUT/explain/$name.json"; log "EXPLAIN $name failed"; }
    else
      { printf 'BEGIN;\nEXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)\n'; sed 's/;[[:space:]]*$//' "$f"; printf ';\nROLLBACK;\n'; } \
        | psql_a "-tA" > "$OUT/explain/$name.json" 2>/dev/null || { rm -f "$OUT/explain/$name.json"; log "EXPLAIN $name skipped: needs $name.args"; }
    fi
  done
}

# --- main ---
command -v jq >/dev/null || die "jq is required"
(( DRY_RUN )) || [[ -n ${K6_RUNNER_HMAC_KEY:-} ]] || die "K6_RUNNER_HMAC_KEY is not set"

CUR=$(current_step | tail -n1)
CUR_IDX=$(index_of "$CUR") || die "ablation_state holds unknown step $CUR"
PLAN=()
while IFS= read -r line; do PLAN+=("$line"); done < <(plan_migrations "$CUR_IDX")

log "target $LABEL (step $STEP), schema now at $CUR, preset $PRESET, ladder $LADDER x$REPEATS, hold $DURATION"
for entry in ${PLAN[@]+"${PLAN[@]}"}; do
  read -r s dir <<<"$entry"
  f=$(mig_file "$s" "$dir")
  if [[ -f $f ]]; then log "  migrate $s $dir (${f#$ROOT/})"
  elif [[ -f $(mig_file "$s" up) || -f $(mig_file "$s" down) ]]; then die "$s has only one of $s.sql / $s.down.sql"
  else log "  $s: API-only step, no SQL"; fi
done
(( DRY_RUN )) && { log "dry run: nothing changed"; exit 0; }

for entry in ${PLAN[@]+"${PLAN[@]}"}; do
  read -r s dir <<<"$entry"
  f=$(mig_file "$s" "$dir")
  # Each file manages its own transactions: A1b runs VACUUM FULL, which cannot run inside one.
  [[ -f $f ]] && { log "applying ${f#$ROOT/}"; psql_a < "$f"; }
done
psql_a <<SQL
CREATE TABLE IF NOT EXISTS ablation_state (id boolean PRIMARY KEY DEFAULT true CHECK (id), step text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO ablation_state (step) VALUES ('$STEP') ON CONFLICT (id) DO UPDATE SET step = EXCLUDED.step, applied_at = now();
SQL

log "VACUUM (ANALYZE) + CHECKPOINT"
printf 'VACUUM (ANALYZE);\nCHECKPOINT;\n' | psql_a
log "restarting $PG_CONTAINER"
ssh "$HOST_A" "docker restart $PG_CONTAINER >/dev/null && until docker exec $PG_CONTAINER pg_isready -q; do sleep 1; done"

FIRST=${LADDER%%,*}
WARM=$(( FIRST / 4 > 0 ? FIRST / 4 : 1 ))
log "warm-up 60s at $WARM RPS (discarded)"
WID=$(run_ladder "$WARM" 60s)
rm -f "$OUT/$WID.json"

mkdir -p "$OUT"
INVALID=0
for (( r = 1; r <= REPEATS; r++ )); do
  log "ladder run $r/$REPEATS"
  check_direct_path
  START=$(date +%s)
  RID=$(run_ladder "$LADDER" "$DURATION")
  snapshot_prometheus "$START" "$(date +%s)"
  validate_run "$RID" || INVALID=$((INVALID + 1))
done

save_explains
if (( INVALID )); then
  log "done with $INVALID invalid run(s): see results/$LABEL/*.invalid; rerun them before using the numbers"
  exit 2
fi
log "done: results in results/$LABEL/"
