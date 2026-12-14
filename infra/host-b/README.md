# Host B

Prometheus, Grafana and node-exporter run in the k3s homelab on the Pi, managed by Argo CD from
[`aidantiu/platform-gitops`](https://github.com/aidantiu/platform-gitops) ([ADR-0020](../../docs/adr/0020-host-b-homelab-monitoring.md)).

| What | Where |
| --- | --- |
| Scrape jobs `dbms-*` | platform-gitops `components/kube-prometheus-stack/values.yaml` (`additionalScrapeConfigs`) |
| Egress to host-a | platform-gitops `components/kube-prometheus-stack/manifests/networkpolicy-egress.yaml` |
| Dashboard "DBMS / Host A" | platform-gitops `components/kube-prometheus-stack/manifests/grafana-dbms-host-a-dashboard-configmap.yaml` |
| Grafana | `http://100.90.142.25:30300` over Tailscale |

The k6 runner (`loadtest/runner/`) will run on the Pi as well.

Saturday, after `terraform destroy`: remove the three items above in platform-gitops, then run `scripts/homelab.sh start` there.
