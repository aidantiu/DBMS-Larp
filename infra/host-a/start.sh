#!/usr/bin/env bash
set -euo pipefail
cd /opt/dbms
docker compose -f infra/host-a/docker-compose.sut.yml up -d
