package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/cache"
	"github.com/aidantiu/DBMS-Larp/api/explain"
	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
	"github.com/aidantiu/DBMS-Larp/api/store"
)

// explainNonces bounds the /explain replay cache. The route allows five requests a
// minute, so this is far above what ten minutes of retention can hold.
const explainNonces = 10_000

type config struct {
	addr        string
	corsOrigin  string
	databaseURL string
	redisAddr   string
	queryDir    string
	globalMode  string
	explainKey  []byte
}

func loadConfig() config {
	cfg := config{
		addr:        os.Getenv("API_ADDR"),
		corsOrigin:  os.Getenv("CORS_ORIGIN"),
		databaseURL: os.Getenv("DATABASE_URL"),
		redisAddr:   os.Getenv("REDIS_ADDR"),
		queryDir:    os.Getenv("QUERY_DIR"),
		globalMode:  os.Getenv("GLOBAL_DB_MODE"),
		explainKey:  []byte(os.Getenv("EXPLAIN_HMAC_KEY")),
	}
	if cfg.addr == "" {
		cfg.addr = ":8080"
	}
	if cfg.globalMode == "" {
		cfg.globalMode = "A0"
	}
	return cfg
}

func healthHandler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status": "ok",
		"mode":   middleware.ModeFromContext(r.Context()),
	})
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

// run holds the server's lifetime so its deferred cleanups (batcher flush, pool
// close) run on shutdown; log.Fatal would skip them.
func run() error {
	cfg := loadConfig()

	ids, err := snowflake.FromEnv()
	if err != nil {
		return err
	}

	registry, err := explain.LoadRegistry(cfg.queryDir)
	if err != nil {
		return err
	}
	log.Printf("explain: %d allowlisted queries from QUERY_DIR=%q", registry.Len(), cfg.queryDir)
	var explainer explain.Executor
	if cfg.databaseURL != "" {
		pg, err := explain.NewPgExecutor(context.Background(), cfg.databaseURL)
		if err != nil {
			return err
		}
		defer pg.Close()
		explainer = pg
	}

	// Messaging and leaderboard routes answer 503 until DATABASE_URL is set.
	var conns handler.Conns
	var queries *handler.Queries
	if cfg.databaseURL != "" {
		st, err := store.Open(context.Background(), cfg.databaseURL)
		if err != nil {
			return err
		}
		defer st.Close()
		conns = st
		if queries, err = handler.LoadQueries(cfg.queryDir); err != nil {
			return err
		}
	}

	// Redis backs the Mode 3 latest-page cache; the API runs without it.
	var msgCache *cache.Cache
	if cfg.redisAddr != "" {
		msgCache = cache.New(cfg.redisAddr)
		if err := msgCache.Ping(context.Background()); err != nil {
			log.Printf("cache: Redis unavailable at %s: %v", cfg.redisAddr, err)
			_ = msgCache.Close()
			msgCache = nil
		} else {
			log.Printf("cache: connected to Redis at %s", cfg.redisAddr)
		}
	}

	// Application routes register here; they all require a demo identity.
	app := http.NewServeMux()
	messaging := handler.NewMessaging(conns, queries, ids)
	messaging.SetCache(msgCache)
	defer messaging.Close() // runs after the server drains: flushes queued batch writes
	messaging.RegisterRoutes(app)
	handler.NewLeaderboard(conns, ids).RegisterRoutes(app)
	// POST /explain needs the operator gateway's signature (EXPLAIN_HMAC_KEY); without a key the route stays closed.
	if len(cfg.explainKey) > 0 {
		app.Handle("POST /explain", middleware.Signed(cfg.explainKey, explainNonces, time.Now)(explain.NewHandler(registry, explainer)))
	} else {
		log.Print("explain: EXPLAIN_HMAC_KEY not set; POST /explain answers 503")
		app.HandleFunc("POST /explain", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "explain signing is not configured"})
		})
	}

	// /health skips identity so probes need no X-User-Id.
	root := http.NewServeMux()
	root.Handle("GET /health", middleware.Mode(cfg.globalMode)(http.HandlerFunc(healthHandler)))
	// /metrics skips identity: Host B's Prometheus scrapes it over Tailscale (job dbms-api).
	root.Handle("GET /metrics", middleware.MetricsHandler())
	// Middleware in spec order: identity, mode resolution, metrics, Mode 1 semaphore, Server-Timing.
	root.Handle("/", middleware.Chain(app,
		middleware.Identity,
		middleware.Mode(cfg.globalMode),
		middleware.Metrics,
		middleware.Mode1Semaphore,
		middleware.ServerTiming,
	))

	// Outer layers apply to every route: request ID+logging, recovery, CORS.
	srvHandler := middleware.Chain(root,
		middleware.RequestID,
		middleware.Logging,
		middleware.Recovery,
		middleware.CORS(cfg.corsOrigin),
		middleware.Gzip,
	)

	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           srvHandler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	sig, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serveErr := make(chan error, 1)
	go func() { serveErr <- srv.ListenAndServe() }()
	log.Printf("API server listening on %s (global mode %s)", cfg.addr, cfg.globalMode)

	select {
	case err := <-serveErr:
		return err
	case <-sig.Done():
	}
	log.Printf("shutting down: draining requests")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(shutdownCtx)
}
