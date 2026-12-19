#!/usr/bin/env bash
# One-time, idempotent Cloudflare setup for the public demo site (#93):
#   - remotely managed tunnel "dbms-demo" with ingress  $SITE_HOSTNAME -> http://127.0.0.1:3000 (Host A gateway)
#   - CNAME $SITE_HOSTNAME -> the tunnel (cloudflared tunnel route dns; uses ~/.cloudflared/cert.pem)
#   - Cloudflare Access app in front of it: one-time PIN login, allow only $SITE_EMAILS
# Prints the tunnel token for CF_TUNNEL_TOKEN in Host A's infra/host-a/.env.
#
# Needs: CLOUDFLARE_API_TOKEN with Account > Cloudflare Tunnel: Edit, Account > Access: Apps and Policies: Edit,
#        Account > Access: Organizations, Identity Providers, and Groups: Edit;
#        CLOUDFLARE_ACCOUNT_ID; Zero Trust enabled on the account (team domain chosen once in the dashboard).
set -euo pipefail

: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN}"
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID}"
SITE_HOSTNAME=${SITE_HOSTNAME:-dbms.ymnwri.com}
SITE_EMAILS=${SITE_EMAILS:-tiuprof77@gmail.com}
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

otp=$(cf GET /access/identity_providers | jq -r '.[] | select(.type=="onetimepin") | .id' | head -1)
if [[ -z $otp ]]; then
  otp=$(cf POST /access/identity_providers '{"type":"onetimepin","name":"One-time PIN","config":{}}' | jq -r .id)
fi
include=$(jq -nc --arg e "$SITE_EMAILS" '[$e | split(",")[] | gsub("^\\s+|\\s+$"; "") | select(. != "") | {email:{email:.}}]')
app=$(jq -nc --arg h "$SITE_HOSTNAME" --arg idp "$otp" --argjson include "$include" '{
  name: "DBMS demo", type: "self_hosted", domain: $h, session_duration: "24h",
  allowed_idps: [$idp], auto_redirect_to_identity: true, app_launcher_visible: false,
  policies: [{name: "Allowed emails", decision: "allow", include: $include}]
}')
existing=$(cf GET /access/apps | jq -r --arg h "$SITE_HOSTNAME" '.[] | select(.domain==$h) | .id' | head -1)
if [[ -n $existing ]]; then
  cf PUT "/access/apps/$existing" "$app" >/dev/null
else
  cf POST /access/apps "$app" >/dev/null
fi
echo "Access: $SITE_HOSTNAME allows $SITE_EMAILS (one-time PIN)" >&2

cf GET "/cfd_tunnel/$tunnel/token" | jq -r .
