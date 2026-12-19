package health_test

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/karim549549/notification-ms/go/internal/health"
)

type pinger struct{ err error }

func (p pinger) Ping(context.Context) error { return p.err }

func get(t *testing.T, handler http.Handler, path string) int {
	t.Helper()
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
	return recorder.Code
}

func TestLivenessDoesNotTouchTheDatabase(t *testing.T) {
	handler := health.Handler(pinger{err: errors.New("down")})
	if got := get(t, handler, "/health"); got != http.StatusOK {
		t.Fatalf("status = %d", got)
	}
}

func TestReadiness(t *testing.T) {
	if got := get(t, health.Handler(pinger{}), "/health/ready"); got != http.StatusOK {
		t.Errorf("healthy database: status = %d", got)
	}
	if got := get(t, health.Handler(pinger{err: errors.New("down")}), "/health/ready"); got != http.StatusServiceUnavailable {
		t.Errorf("database down: status = %d, want 503", got)
	}
}

func TestOnlyGet(t *testing.T) {
	recorder := httptest.NewRecorder()
	health.Handler(pinger{}).ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/health", nil))
	if recorder.Code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d", recorder.Code)
	}
}
