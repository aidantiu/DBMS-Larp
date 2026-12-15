package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/aidantiu/DBMS-Larp/api/middleware"
)

type config struct {
	addr         string
	corsOrigin   string
	databaseURL  string
	redisAddr    string
	workerID     string
	globalMode   string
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

	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", healthHandler)

	// Middleware in spec order: request ID+logging, recovery, CORS, identity,
	// mode resolution, ExplainHandler, Mode 1 semaphore, metrics/Server-Timing.
	handler := middleware.Chain(mux,
		middleware.RequestID,
		middleware.Logging,
		middleware.Recovery,
		middleware.CORS(cfg.corsOrigin),
		middleware.Identity,
		middleware.Mode(cfg.globalMode),
		middleware.ExplainHandler(cfg.databaseURL, cfg.redisAddr, cfg.globalMode),
		middleware.Mode1Semaphore,
		middleware.ServerTiming,
	)

	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
	}

	log.Printf("API server listening on %s (global mode %s)", cfg.addr, cfg.globalMode)
	if err := srv.ListenAndServe(); err != nil {
		log.Fatal(err)
	}
}