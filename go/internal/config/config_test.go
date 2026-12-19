package config_test

import (
	"strings"
	"testing"
	"time"

	"github.com/karim549549/notification-ms/go/internal/config"
)

func lookup(values map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) {
		value, ok := values[name]
		return value, ok
	}
}

func required() map[string]string {
	return map[string]string{
		"PG_HOST":      "localhost",
		"PG_USER":      "postgres",
		"PG_PASSWORD":  "postgres",
		"PG_DB":        "notifications_go",
		"RABBITMQ_URI": "amqp://guest:guest@localhost:5672",
	}
}

func TestDefaults(t *testing.T) {
	cfg, err := config.Parse(lookup(required()))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 3000 || cfg.Dispatcher.Enabled || cfg.Dispatcher.Lease != 120*time.Second {
		t.Errorf("unexpected defaults: %+v", cfg)
	}
	if got := cfg.RabbitMQ.RetryDelays; len(got) != 3 || got[0] != 30*time.Second || got[2] != 30*time.Minute {
		t.Errorf("retry delays = %v", got)
	}
	if cfg.Sentry.Environment != "development" {
		t.Errorf("sentry environment = %q", cfg.Sentry.Environment)
	}
}

func TestReportsEveryProblem(t *testing.T) {
	_, err := config.Parse(lookup(map[string]string{
		"RABBITMQ_URI":             "http://wrong",
		"DISPATCHER_CONCURRENCY":   "99",
		"RABBITMQ_RETRY_DELAYS_MS": "30000,abc",
	}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"PG_HOST", "PG_USER", "PG_PASSWORD", "PG_DB", "RABBITMQ_URI", "DISPATCHER_CONCURRENCY", "RABBITMQ_RETRY_DELAYS_MS"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error does not mention %s:\n%v", want, err)
		}
	}
}

func TestOverrides(t *testing.T) {
	values := required()
	values["DISPATCHER_ENABLED"] = "true"
	values["RABBITMQ_RETRY_DELAYS_MS"] = "1000, 2000"
	values["PG_SSL"] = "true"
	cfg, err := config.Parse(lookup(values))
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.Dispatcher.Enabled || !cfg.Database.SSL || len(cfg.RabbitMQ.RetryDelays) != 2 {
		t.Errorf("overrides not applied: %+v", cfg)
	}
}

func TestRejectsBadBoolean(t *testing.T) {
	values := required()
	values["DISPATCHER_ENABLED"] = "yes"
	if _, err := config.Parse(lookup(values)); err == nil {
		t.Fatal("expected an error")
	}
}
