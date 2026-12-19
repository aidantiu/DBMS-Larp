package main

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type config struct {
	addr, origin, webDir, registryPath string
	sitePin                            string
	apiURL, runnerURL, monitoringURL   *url.URL
	runnerKey, explainKey              []byte
	grafanaToken                       string
	modes                              []string
	timeout                            time.Duration
}

func loadConfig() (config, error) { return configFromEnv(os.LookupEnv) }

func configFromEnv(lookup func(string) (string, bool)) (config, error) {
	get := func(name, fallback string) string {
		if value, ok := lookup(name); ok {
			return strings.TrimSpace(value)
		}
		return fallback
	}
	cfg := config{
		addr:         get("GATEWAY_ADDR", "127.0.0.1:3000"),
		webDir:       get("GATEWAY_WEB_DIR", "../web/dist"),
		registryPath: get("GATEWAY_MONITORING_REGISTRY", "../web/src/features/monitoring/dashboards.json"),
		timeout:      45 * time.Second,
		modes:        []string{},
	}
	host, port, err := net.SplitHostPort(cfg.addr)
	ip := net.ParseIP(host)
	portNumber, portErr := strconv.Atoi(port)
	if err != nil || ip == nil || !ip.IsLoopback() || portErr != nil || portNumber < 1 || portNumber > 65535 {
		return config{}, fmt.Errorf("GATEWAY_ADDR must be a literal loopback IP and port 1..65535")
	}
	cfg.addr = net.JoinHostPort(ip.String(), strconv.Itoa(portNumber))
	browserHost := cfg.addr
	if portNumber == 80 {
		browserHost = strings.TrimSuffix(browserHost, ":80")
	}
	cfg.origin = "http://" + browserHost
	// Behind a TLS tunnel (cloudflared on the same host) the browser sees one public HTTPS origin. The listener
	// stays on loopback; only that exact origin and its Host are then accepted, never the loopback one as well.
	if public := get("GATEWAY_PUBLIC_ORIGIN", ""); public != "" {
		u, err := url.Parse(public)
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Opaque != "" ||
			(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" || u.ForceQuery {
			return config{}, fmt.Errorf("GATEWAY_PUBLIC_ORIGIN must be an https origin with no path, query or credentials")
		}
		cfg.origin = "https://" + strings.ToLower(u.Host)
	}
	// A shared PIN in front of the public site; only meaningful with a public origin.
	if pin, _ := lookup("GATEWAY_SITE_PIN"); pin != "" {
		if !strings.HasPrefix(cfg.origin, "https://") || len(pin) < 6 {
			return config{}, fmt.Errorf("GATEWAY_SITE_PIN needs GATEWAY_PUBLIC_ORIGIN and at least 6 characters")
		}
		cfg.sitePin = pin
	}
	key, _ := lookup("K6_RUNNER_HMAC_KEY")
	cfg.runnerKey = []byte(key)
	if len(cfg.runnerKey) == 0 {
		return config{}, fmt.Errorf("K6_RUNNER_HMAC_KEY is required (server-side only)")
	}
	key, _ = lookup("EXPLAIN_HMAC_KEY")
	cfg.explainKey = []byte(key)
	if len(cfg.explainKey) == 0 {
		return config{}, fmt.Errorf("EXPLAIN_HMAC_KEY is required (server-side only)")
	}
	if cfg.webDir == "" || cfg.registryPath == "" {
		return config{}, fmt.Errorf("gateway asset and registry paths must not be empty")
	}
	if value := get("GATEWAY_UPSTREAM_TIMEOUT", "45s"); value != "" {
		cfg.timeout, err = time.ParseDuration(value)
		if err != nil || cfg.timeout <= 0 {
			return config{}, fmt.Errorf("GATEWAY_UPSTREAM_TIMEOUT must be a positive Go duration")
		}
	} else {
		return config{}, fmt.Errorf("GATEWAY_UPSTREAM_TIMEOUT must not be empty")
	}
	seen := make(map[string]bool)
	if selections := get("GATEWAY_API_MODES", "1,2"); selections != "" {
		for _, item := range strings.Split(selections, ",") {
			mode := strings.TrimSpace(item)
			if !configuredMode(mode) || seen[mode] {
				return config{}, fmt.Errorf("GATEWAY_API_MODES must list unique active API modes (A9 is skipped)")
			}
			seen[mode] = true
			cfg.modes = append(cfg.modes, mode)
		}
	}
	cfg.apiURL, err = configuredURL("GATEWAY_API_URL", get("GATEWAY_API_URL", "http://host-a:8080"))
	if err != nil {
		return config{}, err
	}
	cfg.runnerURL, err = configuredURL("GATEWAY_RUNNER_URL", get("GATEWAY_RUNNER_URL", "http://127.0.0.1:7070"))
	if err != nil {
		return config{}, err
	}
	for name, upstream := range map[string]*url.URL{"GATEWAY_API_URL": cfg.apiURL, "GATEWAY_RUNNER_URL": cfg.runnerURL} {
		if upstream.Path != "" && upstream.Path != "/" {
			return config{}, fmt.Errorf("%s must address the service root", name)
		}
	}
	runnerIP := net.ParseIP(cfg.runnerURL.Hostname())
	if runnerIP == nil || !runnerIP.IsLoopback() {
		return config{}, fmt.Errorf("GATEWAY_RUNNER_URL must use a literal loopback IP")
	}
	if prometheus := get("PROMETHEUS_URL", ""); prometheus != "" {
		cfg.monitoringURL, err = configuredURL("PROMETHEUS_URL", prometheus)
		if err != nil {
			return config{}, err
		}
	} else if grafana, token := get("GRAFANA_URL", ""), get("GRAFANA_TOKEN", ""); grafana != "" && token != "" {
		cfg.monitoringURL, err = configuredURL("GRAFANA_URL", grafana)
		if err != nil {
			return config{}, err
		}
		cfg.monitoringURL.Path = strings.TrimRight(cfg.monitoringURL.Path, "/") + "/api/datasources/proxy/uid/prometheus"
		cfg.grafanaToken = token
	}
	return cfg, nil
}

func configuredMode(mode string) bool {
	switch mode {
	case "1", "2", "3", "A0", "A1", "A1b", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A8b", "A10", "A11", "A12", "A13":
		return true
	}
	return false
}

func configuredURL(name, raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u == nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.Opaque != "" || u.RawPath != "" {
		return nil, fmt.Errorf("%s must be a fixed HTTP(S) service URL without credentials, query or fragment", name)
	}
	return u, nil
}
