// Package config reads the environment once at startup and fails with every
// problem it found, so a bad deployment stops immediately.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port       int
	Database   Database
	RabbitMQ   RabbitMQ
	Dispatcher Dispatcher
	Mail       Mail
	Sentry     Sentry
}

type Database struct {
	Host             string
	Port             int
	User             string
	Password         string
	Name             string
	SSL              bool
	PoolMax          int
	StatementTimeout time.Duration
}

type RabbitMQ struct {
	URI         string
	Queue       string
	Prefetch    int
	RetryDelays []time.Duration
}

type Dispatcher struct {
	Enabled            bool
	Concurrency        int
	BatchSize          int
	PollInterval       time.Duration
	Lease              time.Duration
	RecordSentAttempts int
	RetryMaxAttempts   int
	RetryBaseDelay     time.Duration
	RetryMaxDelay      time.Duration
}

type Mail struct {
	From    string
	SMTPURL string
}

type Sentry struct {
	DSN              string
	Environment      string
	Release          string
	TracesSampleRate float64
}

// Load reads the process environment.
func Load() (Config, error) {
	return Parse(os.LookupEnv)
}

// Parse builds a Config from any lookup function, which keeps tests away from
// the real environment.
func Parse(lookup func(string) (string, bool)) (Config, error) {
	r := &reader{lookup: lookup}

	environment := r.oneOf("NODE_ENV", "development", "development", "test", "production", "PROD", "UAT")
	cfg := Config{
		Port: r.integer("PORT", 3000, 1, 65535),
		Database: Database{
			Host:             r.required("PG_HOST"),
			Port:             r.integer("PG_PORT", 5432, 1, 65535),
			User:             r.required("PG_USER"),
			Password:         r.required("PG_PASSWORD"),
			Name:             r.required("PG_DB"),
			SSL:              r.boolean("PG_SSL", false),
			PoolMax:          r.integer("PG_POOL_MAX", 10, 1, 1000),
			StatementTimeout: r.milliseconds("PG_STATEMENT_TIMEOUT_MS", 5000, 1),
		},
		RabbitMQ: RabbitMQ{
			URI:         r.amqpURI("RABBITMQ_URI"),
			Queue:       r.text("RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE", "notification-envelope-queue"),
			Prefetch:    r.integer("RABBITMQ_PREFETCH", 10, 1, 65535),
			RetryDelays: r.delays("RABBITMQ_RETRY_DELAYS_MS", []time.Duration{30 * time.Second, 5 * time.Minute, 30 * time.Minute}),
		},
		Dispatcher: Dispatcher{
			Enabled:            r.boolean("DISPATCHER_ENABLED", false),
			Concurrency:        r.integer("DISPATCHER_CONCURRENCY", 2, 1, 32),
			BatchSize:          r.integer("DISPATCHER_BATCH_SIZE", 10, 1, 500),
			PollInterval:       r.milliseconds("DISPATCHER_POLL_INTERVAL_MS", 1000, 100),
			Lease:              r.seconds("DISPATCHER_LEASE_SECONDS", 120, 10),
			RecordSentAttempts: r.integer("DISPATCHER_RECORD_SENT_ATTEMPTS", 3, 1, 5),
			RetryMaxAttempts:   r.integer("DISPATCHER_RETRY_MAX_ATTEMPTS", 6, 1, 1000),
			RetryBaseDelay:     r.milliseconds("DISPATCHER_RETRY_BASE_DELAY_MS", 30_000, 1000),
			RetryMaxDelay:      r.milliseconds("DISPATCHER_RETRY_MAX_DELAY_MS", 1_800_000, 1000),
		},
		Mail: Mail{
			From:    r.text("MAIL_FROM", "Notifications <no-reply@example.com>"),
			SMTPURL: r.text("SMTP_URL", ""),
		},
		Sentry: Sentry{
			DSN:              r.text("SENTRY_DSN", ""),
			Environment:      r.text("SENTRY_ENVIRONMENT", environment),
			Release:          r.text("SENTRY_RELEASE", ""),
			TracesSampleRate: r.fraction("SENTRY_TRACES_SAMPLE_RATE", 0.1),
		},
	}

	if len(r.problems) > 0 {
		return Config{}, fmt.Errorf("invalid environment configuration:\n  %s", strings.Join(r.problems, "\n  "))
	}
	return cfg, nil
}

// reader collects problems instead of stopping at the first one.
type reader struct {
	lookup   func(string) (string, bool)
	problems []string
}

func (r *reader) fail(name, message string) {
	r.problems = append(r.problems, name+": "+message)
}

func (r *reader) value(name string) (string, bool) {
	value, ok := r.lookup(name)
	value = strings.TrimSpace(value)
	return value, ok && value != ""
}

func (r *reader) required(name string) string {
	value, ok := r.value(name)
	if !ok {
		r.fail(name, "is required")
	}
	return value
}

func (r *reader) text(name, fallback string) string {
	if value, ok := r.value(name); ok {
		return value
	}
	return fallback
}

func (r *reader) oneOf(name, fallback string, allowed ...string) string {
	value := r.text(name, fallback)
	for _, option := range allowed {
		if value == option {
			return value
		}
	}
	r.fail(name, "must be one of "+strings.Join(allowed, ", "))
	return fallback
}

func (r *reader) boolean(name string, fallback bool) bool {
	value, ok := r.value(name)
	switch {
	case !ok:
		return fallback
	case value == "true":
		return true
	case value == "false":
		return false
	}
	r.fail(name, "must be true or false")
	return fallback
}

func (r *reader) integer(name string, fallback, minimum, maximum int) int {
	value, ok := r.value(name)
	if !ok {
		return fallback
	}
	number, err := strconv.Atoi(value)
	if err != nil || number < minimum || number > maximum {
		r.fail(name, fmt.Sprintf("must be an integer from %d to %d", minimum, maximum))
		return fallback
	}
	return number
}

func (r *reader) milliseconds(name string, fallback, minimum int) time.Duration {
	return time.Duration(r.integer(name, fallback, minimum, int(^uint(0)>>1))) * time.Millisecond
}

func (r *reader) seconds(name string, fallback, minimum int) time.Duration {
	return time.Duration(r.integer(name, fallback, minimum, int(^uint(0)>>1))) * time.Second
}

func (r *reader) fraction(name string, fallback float64) float64 {
	value, ok := r.value(name)
	if !ok {
		return fallback
	}
	number, err := strconv.ParseFloat(value, 64)
	if err != nil || number < 0 || number > 1 {
		r.fail(name, "must be a number from 0 to 1")
		return fallback
	}
	return number
}

func (r *reader) amqpURI(name string) string {
	value := r.required(name)
	if value != "" && !strings.HasPrefix(value, "amqp://") && !strings.HasPrefix(value, "amqps://") {
		r.fail(name, "must start with amqp:// or amqps://")
	}
	return value
}

func (r *reader) delays(name string, fallback []time.Duration) []time.Duration {
	value, ok := r.value(name)
	if !ok {
		return fallback
	}
	var delays []time.Duration
	for _, part := range strings.Split(value, ",") {
		milliseconds, err := strconv.Atoi(strings.TrimSpace(part))
		if err != nil || milliseconds <= 0 {
			r.fail(name, "must be comma-separated positive integers")
			return fallback
		}
		delays = append(delays, time.Duration(milliseconds)*time.Millisecond)
	}
	return delays
}
