#!/usr/bin/env bash
# Starts the Host A stack. Adds go-api once api/ exists.
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo "infra/host-a/.env missing: copy .env.example and set POSTGRES_PASSWORD" >&2
  exit 1
fi

profiles=()
[[ -f ../../api/Dockerfile ]] && profiles=(--profile app)

docker compose -f docker-compose.sut.yml "${profiles[@]}" up -d --build --remove-orphans
docker compose -f docker-compose.sut.yml "${profiles[@]}" ps
