#!/usr/bin/env bash
# Laptop side of the public demo site (#93). k6 stays on this laptop (Host A's CPU belongs to the system
# under test), so the Host A gateway reaches the runner through a reverse SSH tunnel on Host A's loopback.
# Starts the runner if nothing listens on :7070, then holds `ssh -R` open until Ctrl-C.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
set -a
# shellcheck source=/dev/null
. "$root/loadtest/.env"
set +a
: "${HOST_A:?HOST_A missing in loadtest/.env}"

runner_pid=
if ! nc -z 127.0.0.1 7070 2>/dev/null; then
  (cd "$root/loadtest/runner" && exec go run .) &
  runner_pid=$!
  trap '[[ -n $runner_pid ]] && kill "$runner_pid" 2>/dev/null' EXIT
  for _ in $(seq 60); do nc -z 127.0.0.1 7070 2>/dev/null && break; sleep 1; done
fi
nc -z 127.0.0.1 7070 || { echo "runner did not start on :7070" >&2; exit 1; }

echo "runner on :7070 linked to $HOST_A:127.0.0.1:7070; Ctrl-C to stop" >&2
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -R 127.0.0.1:7070:127.0.0.1:7070 "$HOST_A"
