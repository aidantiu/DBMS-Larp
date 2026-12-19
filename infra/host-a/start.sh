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
# Public demo site (#93): only when the tunnel token is configured.
if grep -q '^CF_TUNNEL_TOKEN=.' .env; then
  # The tunnel makes the site public: never start it without the PIN page.
  grep -q '^SITE_PIN=......' .env || { echo "infra/host-a/.env: CF_TUNNEL_TOKEN set but SITE_PIN missing or shorter than 6" >&2; exit 1; }
  profiles+=(--profile site)
fi

docker compose -f docker-compose.sut.yml "${profiles[@]}" up -d --build --remove-orphans
docker compose -f docker-compose.sut.yml "${profiles[@]}" ps
