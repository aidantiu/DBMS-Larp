package main

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/cache"
	"github.com/aidantiu/DBMS-Larp/api/explain"
	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
	"github.com/aidantiu/DBMS-Larp/api/snowflake"
	"github.com/aidantiu/DBMS-Larp/api/store"
)

type config struct {
	addr        string
	corsOrigin  string
	databaseURL string
	redisAddr   string
	queryDir    string
	globalMode  string
}

func loadConfig() config {
	cfg := config{
		addr:        os.Getenv("API_ADDR"),
		corsOrigin:  os.Getenv("CORS_ORIGIN"),
		databaseURL: os.Getenv("DATABASE_URL"),
		redisAddr:   os.Getenv("REDIS_ADDR"),
		queryDir:    os.Getenv("QUERY_DIR"),
		globalMode:  os.Getenv("GLOBAL_DB_MODE"),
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
	cfg := loadConfig()

	ids, err := snowflake.FromEnv()
	if err != nil {
		log.Fatal(err)
	}

	registry, err := explain.LoadRegistry(cfg.queryDir)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("explain: %d allowlisted queries from QUERY_DIR=%q", registry.Len(), cfg.queryDir)
	var explainer explain.Executor
	if cfg.databaseURL != "" {
		pg, err := explain.NewPgExecutor(context.Background(), cfg.databaseURL)
		if err != nil {
			log.Fatal(err)
		}
		defer pg.Close()
		explainer = pg
	}

	// Initialize database connections
	var conns handler.Conns
	if cfg.databaseURL != "" {
		st, err := store.Open(context.Background(), cfg.databaseURL)
		if err != nil {
			log.Fatal(err)
		}
		defer st.Close()
		conns = st
		log.Printf("database: connected")
	} else {
		log.Printf("database: running without database (mock mode)")
	}

	// Initialize messaging DB wrapper with query manifest
	db, err := handler.NewDB(context.Background(), cfg.databaseURL, cfg.queryDir)
	if err != nil {
		log.Fatal(err)
	}
	if db != nil {
		defer db.Close()
	}

	// Initialize Redis cache for Mode 3 (latest-page cache + singleflight)
	var msgCache *cache.Cache
	if cfg.redisAddr != "" {
		msgCache = cache.New(cfg.redisAddr)
		if msgCache != nil {
			if err := msgCache.Ping(context.Background()); err != nil {
				log.Printf("cache: Redis unavailable at %s: %v", cfg.redisAddr, err)
				msgCache = nil
			} else {
				log.Printf("cache: connected to Redis at %s", cfg.redisAddr)
			}
		}
	}

	// Application routes register here; they all require a demo identity.
	app := http.NewServeMux()
	messaging := handler.NewMessaging(db, ids)
	messaging.SetCache(msgCache) // Enable Mode 3 cache if Redis is available
	defer messaging.Close()      // Stop batcher and close cache on shutdown
	messaging.RegisterRoutes(app)
	handler.NewLeaderboard(conns, ids).RegisterRoutes(app)
	app.Handle("POST /explain", explain.NewHandler(registry, explainer))

	// /health skips identity so probes need no X-User-Id.
	root := http.NewServeMux()
	root.Handle("GET /health", middleware.Mode(cfg.globalMode)(http.HandlerFunc(healthHandler)))
	// Middleware in spec order: identity, mode resolution, Mode 1 semaphore, metrics/Server-Timing.
	root.Handle("/", middleware.Chain(app,
		middleware.Identity,
		middleware.Mode(cfg.globalMode),
		middleware.Mode1Semaphore,
		middleware.ServerTiming,
	))

	// Outer layers apply to every route: request ID+logging, recovery, CORS.
	srvHandler := middleware.Chain(root,
		middleware.RequestID,
		middleware.Logging,
		middleware.Recovery,
		middleware.CORS(cfg.corsOrigin),
	)

	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           srvHandler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Printf("API server listening on %s (global mode %s)", cfg.addr, cfg.globalMode)
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}
