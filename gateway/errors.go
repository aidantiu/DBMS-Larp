package main

import (
	"encoding/json"
	"net/http"
	"strings"
)

// Never include upstream addresses, credentials or transport error details in browser responses.
func writeFailure(w http.ResponseWriter, r *http.Request, status int, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if strings.HasPrefix(r.URL.Path, "/monitoring/") {
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "error", "error": message})
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]string{"error": message})
}
