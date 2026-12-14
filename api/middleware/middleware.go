package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

type contextKey string

const (
	requestIDKey contextKey = "requestID"
	userIDKey    contextKey = "userID"
	modeKey      contextKey = "dbMode"
	timingKey    contextKey = "timing"
)

// Chain combines middlewares in spec order (first = outermost).
func Chain(h http.Handler, middlewares ...func(http.Handler) http.Handler) http.Handler {
	for i := len(middlewares) - 1; i >= 0; i-- {
		h = middlewares[i](h)
	}
	return h
}

type Timing struct {
	DBMs    float64
	RedisMs float64
	QueueMs float64
}

func (t *Timing) recordQueue(d time.Duration) { t.QueueMs = d.Seconds() * 1000 }

func timingFromContext(ctx context.Context) *Timing {
	if t, ok := ctx.Value(timingKey).(*Timing); ok {
		return t
	}
	return &Timing{}
}

func RequestIDFromContext(ctx context.Context) string {
	if id, ok := ctx.Value(requestIDKey).(string); ok {
		return id
	}
	return ""
}

func UserIDFromContext(ctx context.Context) string {
	if id, ok := ctx.Value(userIDKey).(string); ok {
		return id
	}
	return ""
}

func ModeFromContext(ctx context.Context) string {
	if m, ok := ctx.Value(modeKey).(string); ok {
		return m
	}
	return ""
}

// TimingFromContext returns the per-request timing holder handlers update
// with DB/Redis durations; the Timing middleware reads it when writing headers.
func TimingFromContext(ctx context.Context) *Timing { return timingFromContext(ctx) }

func contextWithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey, id)
}

func contextWithTiming(ctx context.Context, t *Timing) context.Context {
	return context.WithValue(ctx, timingKey, t)
}

func contextWithUserID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, userIDKey, id)
}

func contextWithMode(ctx context.Context, m string) context.Context {
	return context.WithValue(ctx, modeKey, m)
}

func writeJSONError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}
