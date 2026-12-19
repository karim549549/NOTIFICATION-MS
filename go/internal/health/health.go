// Package health serves the two endpoints this service has.
package health

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

// Pinger is the database, as far as the health check is concerned.
type Pinger interface {
	Ping(ctx context.Context) error
}

// Handler answers GET /health (the process is running) and GET /health/ready
// (the database answers, otherwise status 503).
func Handler(database Pinger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		write(w, http.StatusOK, map[string]any{"status": "ok"})
	})
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := database.Ping(ctx); err != nil {
			write(w, http.StatusServiceUnavailable, map[string]any{
				"status": "error",
				"error":  map[string]any{"database": map[string]string{"status": "down"}},
			})
			return
		}
		write(w, http.StatusOK, map[string]any{
			"status": "ok",
			"info":   map[string]any{"database": map[string]string{"status": "up"}},
		})
	})
	return mux
}

func write(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
