#!/usr/bin/env bash
# Runs one measured ablation step or mode end to end, from Aidan's laptop (ADR-0021).
#
#   loadtest/run-step.sh <A0..A11|A1b|A8b|mode1|mode2> [options]
#
# For the target step it:
#   1. restores the cold A0 whole-cluster snapshot, then applies each forward migration to the target;
#      every transition is marked dirty before SQL, and clean only after success;
#   2. preserves raw dead tuples at A0/A1; later steps VACUUM (ANALYZE), then CHECKPOINT;
#   3. warms up 60 s at 25% of the first ladder rate through the runner and discards that result;
#   4. runs the rate ladder N times through the k6 runner (results/<step>/<run-id>.json);
#   5. saves Prometheus range snapshots (through Grafana's datasource proxy) and EXPLAIN plans into
#      results/<step>/: the registry selects applicable queries; each plan and its metadata is run-scoped.
#
# Options:
#   --preset NAME       k6 script in loadtest/k6/ (default mixed-traffic)
#   --ladder R1,R2,...  RPS per rung (default 100,200,400,600,800,1000)
#   --duration D        hold per rung (default 2m for ablation steps, 5m for modes)
#   --repeats N         ladder repeats (default 1 for ablation steps, 3 for modes; ADR-0012)
#   --keep NAME         prepare the target, capture it as the persistent snapshot NAME (prepared-*),
#                       then stop without any load run (the /demo Before/After states, #64)
#   --dry-run           print the plan and the SQL files, change nothing
#
# Env (from loadtest/.env if present):
#   K6_RUNNER_HMAC_KEY  required; same key as the runner
#   RUNNER_URL          default http://localhost:7070
#   HOST_A              ssh target, default azureuser@host-a
#   PG_CONTAINER        default dbms-sut-postgres-1
#   GRAFANA_URL         default http://100.90.142.25:30300
#   GRAFANA_TOKEN       Grafana service-account token (Viewer); without it, snapshots are skipped
#   QUERY_ARGS_DIR      optional reviewed full-seed .args overrides (same basenames as query files)
#   EXPLAIN_TIMEOUT_MS  operator plan budget, 1000..600000 ms (default 30000); recorded in plan metadata
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
[[ -f "$ROOT/loadtest/.env" ]] && set -a && . "$ROOT/loadtest/.env" && set +a

# Ladder order. A9 is skipped (ADR-0019). API-only steps have no migration folder; that is expected.
STEPS=(A0 A1 A1b A2 A3 A4 A5 A6 A7 A8 A8b A10 A11 A12 A13)

RUNNER_URL=${RUNNER_URL:-http://localhost:7070}
HOST_A=${HOST_A:-azureuser@host-a}
PG_CONTAINER=${PG_CONTAINER:-dbms-sut-postgres-1}
GRAFANA_URL=${GRAFANA_URL:-http://100.90.142.25:30300}
EXPLAIN_TIMEOUT_MS=${EXPLAIN_TIMEOUT_MS:-30000}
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
DURATION=""; REPEATS=""; DRY_RUN=0; KEEP=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --preset)   PRESET=$2; shift 2 ;;
    --ladder)   LADDER=$2; shift 2 ;;
    --duration) DURATION=$2; shift 2 ;;
    --repeats)  REPEATS=$2; shift 2 ;;
    --keep)     KEEP=$2; shift 2 ;;
    --dry-run)  DRY_RUN=1; shift ;;
    *) die "unknown option $1" ;;
  esac
done
if (( IS_MODE )); then DURATION=${DURATION:-5m}; REPEATS=${REPEATS:-3}; else DURATION=${DURATION:-2m}; REPEATS=${REPEATS:-1}; fi
[[ $LADDER =~ ^[0-9]+(,[0-9]+)*$ ]] || die "--ladder must be comma-separated integers"
[[ $REPEATS =~ ^[1-9][0-9]*$ ]] || die "--repeats must be a positive integer"
[[ -z $KEEP || $KEEP =~ ^prepared-[a-zA-Z0-9_-]{1,90}$ ]] || die "--keep must be a snapshot name starting with prepared-"
[[ $EXPLAIN_TIMEOUT_MS =~ ^[1-9][0-9]{0,5}$ ]] && (( EXPLAIN_TIMEOUT_MS >= 1000 && EXPLAIN_TIMEOUT_MS <= 600000 )) || die "EXPLAIN_TIMEOUT_MS must be an integer from 1000 to 600000"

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
  [[ $id =~ ^[a-zA-Z0-9_-]+$ && $id != null ]] || die "runner did not return a safe run id"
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

save_explains() { # run-id; fail closed on every applicable query
  local run=$1 name file types setup args f destination count=0
  local registry="$QUERY_DIR/manifest.json" args_dir=${QUERY_ARGS_DIR:-$QUERY_DIR}
  [[ -f $registry ]] || die "missing query manifest"
  destination="$OUT/explain/$run"
  mkdir -p "$destination"
  while IFS=$'\t' read -r name file types setup; do
    [[ $name =~ ^[a-z][a-z0-9_]*$ && $file =~ ^[a-z][a-z0-9_]*\.sql$ ]] || die "unsafe registry entry"
    f="$QUERY_DIR/$file"
    [[ -f $f && -f $args_dir/${file%.sql}.args ]] || die "missing SQL/args for $name"
    args=$(tr -d '\r\n' < "$args_dir/${file%.sql}.args")
    [[ -n $args ]] || die "empty arguments for $name"
    printf '%s\n' "$args" > "$destination/$name.args"
    { printf "BEGIN;\nSET LOCAL statement_timeout = '%sms';\n" "$EXPLAIN_TIMEOUT_MS"
      if [[ -n $setup ]]; then
        printf 'PREPARE evidence_setup(%s) AS %s\nEXECUTE evidence_setup(%s);\n' "$types" "$setup" "$args"
      fi
      printf 'PREPARE q(%s) AS\n' "$types"
      cat "$f"
      printf '\nEXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) EXECUTE q(%s);\nROLLBACK;\n' "$args"
    } | psql_a "-tA" > "$destination/$name.json" || die "EXPLAIN $name failed ($STEP/$run)"
    jq -e 'type == "array" and length > 0 and (.[0].Plan | type == "object")' "$destination/$name.json" >/dev/null || die "invalid EXPLAIN JSON for $name"
    count=$((count + 1))
  done < <(jq -r --arg step "$STEP" '.queries[] as $q | $q.variants[] | select(.steps | index($step)) | [$q.name,.file,($q.parameters | map(.type) | join(",")),(.setup // "")] | @tsv' "$registry")
  (( count > 0 )) || die "no applicable queries for $STEP"
  local commit dirty seed
  commit=$(git -C "$ROOT" rev-parse HEAD)
  dirty=false; [[ -z $(git -C "$ROOT" status --porcelain -- db loadtest) ]] || dirty=true
  seed=$(ssh "$HOST_A" 'sudo -n cat /data/dbms-snapshots/baseline/cluster.sha256')
  jq --arg step "$STEP" '{version,queries:[.queries[] | .variants |= map(select(.steps | index($step))) | select(.variants | length > 0)]}' "$registry" > "$destination/queries.json"
  jq -n --arg commit "$commit" --argjson dirty "$dirty" --arg step "$STEP" --arg run "$run" --arg seed "$seed" --argjson count "$count" --argjson timeout "$EXPLAIN_TIMEOUT_MS" \
    '{commit:$commit,worktree_dirty:$dirty,step:$step,run_id:$run,baseline_checksum:$seed,query_count:$count,explain_timeout_ms:$timeout}' > "$destination/metadata.json"
}

snapshot_cluster() { # fixed host-side paths; no browser/API entrypoint
  ssh "$HOST_A" "sudo -n bash -s -- '$1' '$2' '$PG_CONTAINER'" < "$ROOT/loadtest/pg-snapshot.sh"
}

set_state() { # step dirty
  psql_a <<SQL
CREATE TABLE IF NOT EXISTS ablation_state (id boolean PRIMARY KEY DEFAULT true CHECK (id), step text NOT NULL, dirty boolean NOT NULL DEFAULT false, applied_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE ablation_state ADD COLUMN IF NOT EXISTS dirty boolean NOT NULL DEFAULT false;
INSERT INTO ablation_state (step,dirty) VALUES ('$1',$2) ON CONFLICT (id) DO UPDATE SET step=EXCLUDED.step,dirty=EXCLUDED.dirty,applied_at=now();
SQL
}

prepare_target() {
  local s f i
  snapshot_cluster restore baseline
  [[ $(current_step | tail -n1) == A0 ]] || die "baseline is not A0"
  # postgres_exporter's stat_statements collector (Grafana "Top statements") needs the extension in
  # this database; a baseline captured from a recreated database lacks it. Prepared snapshots inherit it.
  echo 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements;' | psql_a
  for (( i=1; i<=TARGET_IDX; i++ )); do
    s=${STEPS[$i]}; f=$(mig_file "$s" up)
    case "$s" in
      A1b|A2|A5|A6|A7|A8|A8b|A11)
        [[ -f $f && -f $(mig_file "$s" down) ]] || die "missing migration pair for $s"
        set_state "${STEPS[$((i - 1))]}" true
        psql_a < "$f" || die "$s failed; state is dirty; restore baseline before resuming"
        ;;
    esac
    set_state "$s" false
  done
  if [[ $STEP == A0 || $STEP == A1 ]]; then
    # Never reclaim the deliberately dead raw tuples before A1b.
    printf 'ANALYZE messages_raw;\nANALYZE player_stats_raw;\nANALYZE matches_raw;\nCHECKPOINT;\n' | psql_a
  else
    printf 'VACUUM (ANALYZE);\nCHECKPOINT;\n' | psql_a
  fi
}

# --- main ---
command -v jq >/dev/null || die "jq is required"
[[ $PG_CONTAINER =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || die "invalid PG_CONTAINER"
(( TARGET_IDX <= $(index_of A11) )) || die "SQL registry supports Must steps through A11; optional modes need a reviewed extension"
(( DRY_RUN )) || [[ -n $KEEP || -n ${K6_RUNNER_HMAC_KEY:-} ]] || die "K6_RUNNER_HMAC_KEY is not set"

CUR=$(current_step | tail -n1)
index_of "$CUR" >/dev/null || die "ablation_state holds unknown step $CUR"
PLAN=()
# Every measured invocation starts from the immutable A0 snapshot.
while IFS= read -r line; do PLAN+=("$line"); done < <(plan_migrations 0)

log "target $LABEL (step $STEP), schema now at $CUR; restore baseline A0, preset $PRESET, ladder $LADDER x$REPEATS, hold $DURATION"
for entry in ${PLAN[@]+"${PLAN[@]}"}; do
  read -r s dir <<<"$entry"
  f=$(mig_file "$s" "$dir")
  case "$s" in
    A1b|A2|A5|A6|A7|A8|A8b|A11)
      [[ -f $f && -f $(mig_file "$s" down) ]] || die "missing migration pair for $s" ;;
  esac
  if [[ -f $f ]]; then log "  migrate $s $dir (${f#$ROOT/})"
  elif [[ -f $(mig_file "$s" up) || -f $(mig_file "$s" down) ]]; then die "$s has only one of $s.sql / $s.down.sql"
  else log "  $s: API-only step, no SQL"; fi
done
(( DRY_RUN )) && { log "dry run: nothing changed"; exit 0; }

prepare_target
if [[ -n $KEEP ]]; then
  snapshot_cluster capture "$KEEP"
  log "kept snapshot $KEEP at step $STEP; Host A stays on it. No load run."
  exit 0
fi
PREPARED="prepared-$STEP-$$"
trap 'snapshot_cluster discard "$PREPARED" || true' EXIT
snapshot_cluster capture "$PREPARED"
# Fail on a bad query or .args file now, not after the first ladder. Each repeat restores the
# prepared snapshot first, so these rolled-back plans leave nothing in the measured state.
log "EXPLAIN preflight"
save_explains preflight
rm -rf -- "$OUT/explain/preflight"

FIRST=${LADDER%%,*}
WARM=$(( FIRST / 4 > 0 ? FIRST / 4 : 1 ))
mkdir -p "$OUT"
INVALID=0
for (( r = 1; r <= REPEATS; r++ )); do
  snapshot_cluster restore "$PREPARED"
  log "warm-up 60s at $WARM RPS (discarded)"
  WID=$(run_ladder "$WARM" 60s)
  rm -f "$OUT/$WID.json"
  log "ladder run $r/$REPEATS"
  check_direct_path
  START=$(date +%s)
  RID=$(run_ladder "$LADDER" "$DURATION")
  snapshot_prometheus "$START" "$(date +%s)"
  validate_run "$RID" || INVALID=$((INVALID + 1))
  save_explains "$RID"
done

if (( INVALID )); then
  log "done with $INVALID invalid run(s): see results/$LABEL/*.invalid; rerun them before using the numbers"
  exit 2
fi
log "done: results in results/$LABEL/"
