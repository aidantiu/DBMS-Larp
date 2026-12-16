#!/usr/bin/env bash
# Overnight ablation: runs loadtest/run-step.sh for every active step in ladder order, then writes one
# summary table. From Aidan's laptop with the runner up (ADR-0021); Host A must stay on overnight (ADR-0024).
#
#   loadtest/run-ablation.sh [--from STEP] [--to STEP] [--preset P] [--ladder R,..] [--duration D] [--dry-run]
#
# A step that fails or has invalid runs is recorded and the next step still runs; the script exits 1 if any
# step did. The summary goes to results/ablation-<UTC timestamp>.csv (one row per ladder run, client-side
# k6 numbers; the server-side gate p95 comes from the Prometheus snapshots in results/<step>/prometheus/).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
STEPS=(A0 A1 A1b A2 A3 A4 A5 A6 A7 A8 A8b A10 A11)   # Must scope; extend with reviewed SQL registry for A12/A13

die() { echo "run-ablation: $*" >&2; exit 1; }
log() { echo "$(date +%H:%M:%S) $*"; }

FROM=${STEPS[0]}; TO=${STEPS[${#STEPS[@]}-1]}; PASS=(); DRY_RUN=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --from) FROM=$2; shift 2 ;;
    --to)   TO=$2; shift 2 ;;
    --preset|--ladder|--duration) PASS+=("$1" "$2"); shift 2 ;;
    --dry-run) DRY_RUN=1; PASS+=(--dry-run); shift ;;
    *) die "unknown option $1" ;;
  esac
done

index_of() { local i; for i in "${!STEPS[@]}"; do [[ ${STEPS[$i]} == "$1" ]] && { echo "$i"; return; }; done; return 1; }
FI=$(index_of "$FROM") || die "unknown step $FROM (known: ${STEPS[*]})"
TI=$(index_of "$TO")   || die "unknown step $TO (known: ${STEPS[*]})"
(( FI <= TI )) || die "--from $FROM comes after --to $TO"

SUMMARY="$ROOT/results/ablation-$(date -u +%Y%m%dT%H%M%SZ).csv"
(( DRY_RUN )) || { mkdir -p "$ROOT/results"; echo "step,run_id,status,valid,requests,rps,client_p95_ms,error_rate" > "$SUMMARY"; }

# Keep the laptop awake for the whole run (macOS); the load generator sleeping would ruin every later step.
CAFF=()
(( DRY_RUN )) || ! command -v caffeinate >/dev/null || CAFF=(caffeinate -i)

FAILED=()
for (( i = FI; i <= TI; i++ )); do
  step=${STEPS[$i]}
  log "=== $step ($((i - FI + 1))/$((TI - FI + 1))) ==="
  marker=$(mktemp)
  rc=0
  "${CAFF[@]+"${CAFF[@]}"}" "$ROOT/loadtest/run-step.sh" "$step" ${PASS[@]+"${PASS[@]}"} || rc=$?
  if (( ! DRY_RUN )); then
    shopt -s nullglob
    for f in "$ROOT/results/$step"/*.json; do
      [[ $f -nt $marker ]] || continue
      id=$(basename "$f" .json)
      valid=yes; [[ -f "$ROOT/results/$step/$id.invalid" ]] && valid=no
      jq -r --arg s "$step" --arg v "$valid" '[$s, .id, .status, $v,
          (.summary.metrics.http_reqs.count // 0 | floor),
          (.summary.metrics.http_reqs.rate // 0 | . * 10 | round / 10),
          (.summary.metrics.http_req_duration["p(95)"] // 0 | . * 10 | round / 10),
          (.summary.metrics.http_req_failed.value // 0)] | @csv' "$f" >> "$SUMMARY"
    done
  fi
  rm -f "$marker"
  (( rc == 0 )) || { FAILED+=("$step"); log "$step ended with exit $rc; continuing"; }
done

(( DRY_RUN )) && { log "dry run: nothing changed"; exit 0; }
log "summary: ${SUMMARY#"$ROOT"/}"
column -s, -t < "$SUMMARY"
(( ${#FAILED[@]} == 0 )) || { log "failed or invalid steps: ${FAILED[*]} (rerun each with: loadtest/run-step.sh <step>)"; exit 1; }
