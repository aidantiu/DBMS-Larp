#!/usr/bin/env bash
# One-time, idempotent Cloudflare setup for the public demo site (#93):
#   - remotely managed tunnel "dbms-demo" with ingress  $SITE_HOSTNAME -> http://127.0.0.1:3000 (Host A gateway)
#   - CNAME $SITE_HOSTNAME -> the tunnel (cloudflared tunnel route dns; uses ~/.cloudflared/cert.pem)
# Prints the tunnel token for CF_TUNNEL_TOKEN in Host A's infra/host-a/.env. The site itself is guarded by
# the gateway's PIN page (GATEWAY_SITE_PIN), not by Cloudflare.
#
# Token: CLOUDFLARE_API_TOKEN (Account > Cloudflare Tunnel: Edit), or wrangler's login (`npx wrangler login`).
set -euo pipefail

if [[ -z ${CLOUDFLARE_API_TOKEN:-} ]]; then
  # Wrangler keeps its config in one of these, depending on the OS; the other is usually missing.
  CLOUDFLARE_API_TOKEN=$(cat "$HOME/Library/Preferences/.wrangler/config/default.toml" "$HOME/.config/.wrangler/config/default.toml" 2>/dev/null |
    sed -n 's/^oauth_token = "\(.*\)"/\1/p' | head -1 || true)
fi
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN or run npx wrangler login}"
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
SITE_HOSTNAME=${SITE_HOSTNAME:-dbms.ymnwri.com}
TUNNEL_NAME=${TUNNEL_NAME:-dbms-demo}
api="https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID"

cf() { # cf METHOD PATH [JSON]: fails loudly on a Cloudflare error
  local out
  out=$(curl -sS -X "$1" "$api$2" -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" ${3:+--data "$3"})
  if [[ $(jq -r .success <<<"$out") != true ]]; then
    echo "cloudflare: $1 $2 failed: $(jq -c .errors <<<"$out")" >&2
    exit 1
  fi
  jq -c .result <<<"$out"
}

tunnel=$(cf GET "/cfd_tunnel?is_deleted=false&name=$TUNNEL_NAME" | jq -r '.[0].id // empty')
if [[ -z $tunnel ]]; then
  tunnel=$(cf POST /cfd_tunnel "$(jq -nc --arg n "$TUNNEL_NAME" '{name:$n, config_src:"cloudflare"}')" | jq -r .id)
  echo "created tunnel $TUNNEL_NAME ($tunnel)" >&2
fi
cf PUT "/cfd_tunnel/$tunnel/configurations" "$(jq -nc --arg h "$SITE_HOSTNAME" \
  '{config:{ingress:[{hostname:$h, service:"http://127.0.0.1:3000"}, {service:"http_status:404"}]}}')" >/dev/null
cloudflared tunnel route dns --overwrite-dns "$tunnel" "$SITE_HOSTNAME" >&2

cf GET "/cfd_tunnel/$tunnel/token" | jq -r .
