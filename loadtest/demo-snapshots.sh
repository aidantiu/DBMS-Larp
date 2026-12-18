#!/usr/bin/env bash
# Prepares the two physical database states the /demo Before / After buttons switch between (#64)
# and records their sizes and restore times. From Aidan's laptop; changes Host A, so nothing else
# (run-step.sh, run-ablation.sh) may be using it.
#
#   loadtest/demo-snapshots.sh
#
#   baseline      A0, bloated full seed (#14); must already exist (captured by the seeder run)
#   prepared-A11  baseline migrated through A11, VACUUM (ANALYZE), CHECKPOINT; created here once
#
# Ends with Host A restored to prepared-A11 (the After state). Writes results/demo-snapshots-<UTC>.md.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
[[ -f "$ROOT/loadtest/.env" ]] && set -a && . "$ROOT/loadtest/.env" && set +a
HOST_A=${HOST_A:-azureuser@host-a}
PG_CONTAINER=${PG_CONTAINER:-dbms-sut-postgres-1}
AFTER=prepared-A11

die() { echo "demo-snapshots: $*" >&2; exit 1; }
log() { echo "$(date +%H:%M:%S) $*" >&2; }

others=$(pgrep -fl 'loadtest/run-(step|ablation)\.sh' || true)
[[ -z $others ]] || die "Host A is in use by another run; wait for it to finish:
$others"

snapshot() { ssh "$HOST_A" "sudo -n bash -s -- '$1' '$2' '$PG_CONTAINER'" < "$ROOT/loadtest/pg-snapshot.sh"; }
remote_size() { ssh "$HOST_A" "sudo -n du -sh /data/dbms-snapshots/$1 | cut -f1"; }
exists() { ssh "$HOST_A" "sudo -n test -f /data/dbms-snapshots/$1/cluster.tar"; }
timed_restore() { # name -> seconds
  local t0
  t0=$(date +%s)
  snapshot restore "$1"
  echo $(( $(date +%s) - t0 ))
}

exists baseline || die "no baseline snapshot on Host A; load and bloat the full seed first (#14)"
if exists "$AFTER"; then
  log "$AFTER already exists; keeping it"
else
  log "preparing $AFTER from baseline (restore, migrate through A11, vacuum, capture)"
  "$ROOT/loadtest/run-step.sh" mode2 --keep "$AFTER"
fi

log "timing restore of baseline"
before_secs=$(timed_restore baseline)
log "timing restore of $AFTER"
after_secs=$(timed_restore "$AFTER")

report="$ROOT/results/demo-snapshots-$(date -u +%Y%m%dT%H%M%SZ).md"
mkdir -p "$ROOT/results"
{
  echo "# Demo snapshots on Host A ($(date -u +%Y-%m-%dT%H:%MZ))"
  echo
  echo "| Snapshot | Step | Archive size | Restore time |"
  echo "|---|---|---|---|"
  echo "| baseline (Before) | A0 | $(remote_size baseline) | ${before_secs} s |"
  echo "| $AFTER (After) | A11 | $(remote_size "$AFTER") | ${after_secs} s |"
  echo
  echo "Free space on /data: $(ssh "$HOST_A" "df -h /data | awk 'NR==2 {print \$4}'"). Host A is now on $AFTER."
} > "$report"
cat "$report"
log "report: ${report#"$ROOT"/}"
