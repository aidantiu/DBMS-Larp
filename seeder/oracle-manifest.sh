#!/usr/bin/env bash
# Records SHA-256, size and row count of every Oracle's Elixir CSV in data/raw/,
# so a seed can be traced to the exact source files.
set -euo pipefail
cd "$(dirname "$0")/../data/raw"
shopt -s nullglob
files=(*_LoL_esports_match_data_from_OraclesElixir.csv)
(( ${#files[@]} )) || { echo "no Oracle's Elixir CSVs in data/raw/" >&2; exit 1; }
for f in "${files[@]}"; do
  jq -n --arg file "$f" --arg sha256 "$(shasum -a 256 "$f" | cut -d' ' -f1)" \
    --argjson bytes "$(wc -c < "$f")" --argjson rows "$(( $(wc -l < "$f") - 1 ))" \
    '{file:$file, sha256:$sha256, bytes:$bytes, rows:$rows}'
done | jq -s '{source:"Oracle'\''s Elixir", files:.}' > MANIFEST.json
cat MANIFEST.json
