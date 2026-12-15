package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/handler"
	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

type config struct {
	addr        string
	corsOrigin  string
	databaseURL string
	redisAddr   string
	workerID    string
	globalMode  string
}

func loadConfig() config {
	cfg := config{
		addr:        os.Getenv("API_ADDR"),
		corsOrigin:  os.Getenv("CORS_ORIGIN"),
		databaseURL: os.Getenv("DATABASE_URL"),
		redisAddr:   os.Getenv("REDIS_ADDR"),
		workerID:    os.Getenv("WORKER_ID"),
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

	// Application routes register here; they all require a demo identity.
	app := http.NewServeMux()
	handler.NewMessaging().RegisterRoutes(app)

	// /health skips identity so probes need no X-User-Id.
	root := http.NewServeMux()
	root.Handle("GET /health", middleware.Mode(cfg.globalMode)(http.HandlerFunc(healthHandler)))
	// /explain is an admin-only endpoint that runs EXPLAIN ANALYZE BUFFERS
	// against allowlisted queries. Protected by X-Admin-Id header and rate-limited.
	root.Handle("POST /explain", middleware.ExplainHandler(cfg.DatabaseURL, cfg.RedisAddr, cfg.GlobalMode)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSONError(w, http.StatusNotFound, "unknown query")
	})))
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