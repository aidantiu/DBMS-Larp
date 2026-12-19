# Public demo site (dbms.ymnwri.com)

The operator console (`/app`, `/admin`, `/admin/metrics`, `/demo`) at **<https://dbms.ymnwri.com>**, for the demo ([#93](https://github.com/aidantiu/DBMS-Larp/issues/93)).

```mermaid
flowchart LR
  browser["Browser"] -->|"HTTPS, Cloudflare Access login"| edge["Cloudflare"]
  edge -->|"tunnel dbms-demo"| cloudflared["cloudflared on Host A"]
  cloudflared --> gateway["Operator gateway: Host A 127.0.0.1:3000"]
  gateway -->|"/api"| api["Go API: 127.0.0.1:8080"]
  gateway -->|"/runner, signed"| link["Host A 127.0.0.1:7070 (ssh -R)"]
  link --> runner["k6 runner on Aidan's laptop"]
  runner -->|"measured workload"| api
  gateway -->|"/monitoring"| grafana["Grafana / Prometheus on Host B"]
```

- **Login:** Cloudflare Access sends a one-time PIN to an allowed email. Nobody else reaches the gateway.
- **Gateway:** the same Go service as on the laptop, with `GATEWAY_PUBLIC_ORIGIN=https://dbms.ymnwri.com`. It still listens on loopback only and accepts only that Host and Origin; the session cookie is `Secure`.
- **k6 stays on the laptop:** Host A's CPU belongs to the system under test. The `/demo` button and the Benchmark console's load runner need the laptop online with `link-runner.sh` running; every other page works without it.

## One-time Cloudflare setup

Zero Trust must be enabled once in the Cloudflare dashboard (pick a team name; Free plan). Then, with an API token for the account that owns `ymnwri.com` (Cloudflare Tunnel: Edit; Access: Apps and Policies: Edit; Access: Organizations, Identity Providers, and Groups: Edit):

```sh
CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… SITE_EMAILS=tiuprof77@gmail.com infra/site/cloudflare.sh
```

It creates or updates the tunnel, its ingress, the DNS record and the Access app, and prints the tunnel token. Rerun it to change the allowed emails.

## Host A

In `infra/host-a/.env`, set `CF_TUNNEL_TOKEN` (the printed token), `K6_RUNNER_HMAC_KEY` (the laptop runner's key from `loadtest/.env`), `GRAFANA_URL` and `GRAFANA_TOKEN`. `infra/host-a/start.sh` then builds and starts `gateway` and `cloudflared` with the rest of the stack. An empty `CF_TUNNEL_TOKEN` keeps the site off.

## Demo day

1. Start Host A (it is stopped between sessions) and run `infra/host-a/start.sh` there.
2. On the laptop: `infra/site/link-runner.sh` (starts the runner if needed and links it to Host A).
3. Open <https://dbms.ymnwri.com/admin>, enter the emailed PIN, pick the **Admin** player.
