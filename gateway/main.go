package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path"
	"strings"
	"sync"
	"syscall"
	"time"
)

const securityPolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

type gateway struct {
	cfg               config
	sessions          *sessionStore
	proxy, monitoring http.Handler
	demo              http.Handler // /demo-runner/*: the /demo page's fixed runs (demo.go)
	assets            *os.Root
	pin               *sitePin // nil unless GATEWAY_SITE_PIN is set
	closeOnce         sync.Once
}

func newGateway(cfg config) (*gateway, error) {
	assets, err := os.OpenRoot(cfg.webDir)
	if err != nil {
		return nil, fmt.Errorf("open built frontend: %w", err)
	}
	index, err := assets.Stat("index.html")
	if err != nil || !index.Mode().IsRegular() {
		_ = assets.Close()
		return nil, fmt.Errorf("GATEWAY_WEB_DIR must contain a built index.html; run npm run build in web first")
	}
	monitoring, err := newMonitoring(cfg.registryPath, cfg.monitoringURL, cfg.grafanaToken, cfg.timeout)
	if err != nil {
		_ = assets.Close()
		return nil, fmt.Errorf("load monitoring registry: %w", err)
	}
	sessions := newSessionStore(8 * time.Hour)
	// TLS ends at the tunnel, so r.TLS is nil even though the browser only ever uses HTTPS.
	sessions.secure = strings.HasPrefix(cfg.origin, "https://")
	var pin *sitePin
	if cfg.sitePin != "" {
		pin = newSitePin(cfg.sitePin, sessions.secure)
	}
	px := newProxy(cfg.apiURL, cfg.runnerURL, cfg.runnerKey, cfg.explainKey, cfg.modes, cfg.timeout)
	return &gateway{cfg: cfg, assets: assets, sessions: sessions, pin: pin,
		proxy: px, demo: http.HandlerFunc(px.(*proxy).serveDemo), monitoring: monitoring}, nil
}

func (g *gateway) Close() {
	g.closeOnce.Do(func() { g.sessions.Close(); _ = g.assets.Close() })
}

func (g *gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", securityPolicy)
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// same-origin, not no-referrer: under no-referrer browsers send "Origin: null" on form posts and
	// same-origin fetch POSTs, which the Origin checks (site-login, trustedBrowser) rightly reject.
	// Referrers still never leave this origin.
	w.Header().Set("Referrer-Policy", "same-origin")
	w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
	if _, host, _ := strings.Cut(g.cfg.origin, "://"); r.Host != host {
		writeFailure(w, r, http.StatusForbidden, "Untrusted gateway host.")
		return
	}
	if r.URL.IsAbs() || r.URL.Path != path.Clean(r.URL.Path) || strings.Contains(r.URL.Path, "\\") || r.URL.EscapedPath() != r.URL.Path {
		writeFailure(w, r, http.StatusBadRequest, "Invalid request path.")
		return
	}
	dynamic := r.URL.Path == "/session" || strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/runner/") ||
		strings.HasPrefix(r.URL.Path, "/monitoring/") || strings.HasPrefix(r.URL.Path, "/demo-runner/")
	if g.pin != nil && !g.pin.allowed(r) {
		g.pin.serve(w, r, g.cfg.origin, dynamic)
		return
	}
	if dynamic {
		w.Header().Set("Cache-Control", "no-store")
		if !trustedBrowser(r, g.cfg.origin) {
			writeFailure(w, r, http.StatusForbidden, "A same-origin browser request is required.")
			return
		}
	}
	switch {
	case r.URL.Path == "/session":
		if r.URL.RawQuery != "" {
			writeFailure(w, r, http.StatusBadRequest, "Session routes accept no query parameters.")
			return
		}
		switch r.Method {
		case http.MethodGet:
			g.sessions.Bootstrap(w, r, g.cfg.modes)
		case http.MethodDelete:
			g.sessions.Logout(w, r)
		default:
			w.Header().Set("Allow", "GET, DELETE")
			writeFailure(w, r, http.StatusMethodNotAllowed, "Unsupported session method.")
		}
	case strings.HasPrefix(r.URL.Path, "/monitoring/"):
		g.monitoring.ServeHTTP(w, r)
	case strings.HasPrefix(r.URL.Path, "/demo-runner/"):
		// Fixed bodies only; the site PIN and the same-origin check above gate it, like the Vite route.
		g.demo.ServeHTTP(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/"), strings.HasPrefix(r.URL.Path, "/runner/"):
		sessionContext, ok := g.sessions.Authenticate(w, r)
		if !ok {
			return
		}
		ctx, cancel := context.WithCancel(r.Context())
		stop := context.AfterFunc(sessionContext, cancel)
		defer stop()
		defer cancel()
		if sessionContext.Err() != nil {
			cancel()
		}
		g.proxy.ServeHTTP(w, r.WithContext(ctx))
	default:
		g.serveAsset(w, r)
	}
}

func (g *gateway) serveAsset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeFailure(w, r, http.StatusMethodNotAllowed, "Static assets are read-only.")
		return
	}
	name := ""
	switch {
	case r.URL.Path == "/", r.URL.Path == "/app", strings.HasPrefix(r.URL.Path, "/app/"), r.URL.Path == "/admin", r.URL.Path == "/admin/metrics", r.URL.Path == "/demo":
		name = "index.html"
		w.Header().Set("Cache-Control", "no-cache")
	case strings.HasPrefix(r.URL.Path, "/assets/"):
		name = strings.TrimPrefix(r.URL.Path, "/")
		for _, segment := range strings.Split(name, "/") {
			if strings.HasPrefix(segment, ".") {
				writeFailure(w, r, http.StatusNotFound, "Asset not found.")
				return
			}
		}
	default:
		writeFailure(w, r, http.StatusNotFound, "Route not found.")
		return
	}
	file, err := g.assets.Open(name)
	if err != nil {
		writeFailure(w, r, http.StatusNotFound, "Asset not found.")
		return
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil || !info.Mode().IsRegular() {
		writeFailure(w, r, http.StatusNotFound, "Asset not found.")
		return
	}
	http.ServeContent(w, r, name, info.ModTime(), file)
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	g, err := newGateway(cfg)
	if err != nil {
		return err
	}
	defer g.Close()
	listener, err := net.Listen("tcp", cfg.addr)
	if err != nil {
		return err
	}
	srv := &http.Server{Handler: g, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	result := make(chan error, 1)
	go func() { result <- srv.Serve(listener) }()
	log.Printf("operator gateway listening on %s", cfg.origin)
	select {
	case err := <-result:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-ctx.Done():
		g.Close() // Revocation releases SSE handlers before Shutdown waits for them.
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdown)
	}
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
