// Package observability sets up logging and error reporting.
//
// One rule decides the level of a log line:
//
//	error  a person has to act: a dead batch, a dead-lettered message
//	warn   expected trouble that the system handles: a retry, a lost connection
//	info   normal events
//
// Only errors go to Sentry. If retries raised alerts, the alerts would be noise
// and people would stop reading them.
package observability

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"time"

	"github.com/getsentry/sentry-go"

	"github.com/karim549549/notification-ms/go/internal/config"
)

// Setup returns the logger, and a function that flushes Sentry on shutdown.
// Without a DSN, errors are only logged.
func Setup(out io.Writer, cfg config.Sentry) (*slog.Logger, func(), error) {
	var handler slog.Handler = slog.NewJSONHandler(out, nil)
	flush := func() {}

	if cfg.DSN != "" {
		err := sentry.Init(sentry.ClientOptions{
			Dsn:              cfg.DSN,
			Environment:      cfg.Environment,
			Release:          cfg.Release,
			TracesSampleRate: cfg.TracesSampleRate,
		})
		if err != nil {
			return nil, nil, fmt.Errorf("start Sentry: %w", err)
		}
		handler = &sentryHandler{Handler: handler}
		flush = func() { sentry.Flush(2 * time.Second) }
	}
	return slog.New(handler), flush, nil
}

// sentryHandler reports every error-level record, and logs it as usual.
type sentryHandler struct {
	slog.Handler
}

func (h *sentryHandler) Handle(ctx context.Context, record slog.Record) error {
	if record.Level >= slog.LevelError {
		report(record)
	}
	return h.Handler.Handle(ctx, record)
}

func (h *sentryHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &sentryHandler{Handler: h.Handler.WithAttrs(attrs)}
}

func (h *sentryHandler) WithGroup(name string) slog.Handler {
	return &sentryHandler{Handler: h.Handler.WithGroup(name)}
}

// report sends the error attribute, or the message when there is none, with
// the other attributes as context. Logs carry identifiers, not contents, so
// the attributes are safe to send.
func report(record slog.Record) {
	cause := errors.New(record.Message)
	extras := map[string]any{}
	record.Attrs(func(attr slog.Attr) bool {
		if err, ok := attr.Value.Any().(error); ok && attr.Key == "error" {
			cause = fmt.Errorf("%s: %w", record.Message, err)
			return true
		}
		extras[attr.Key] = attr.Value.Any()
		return true
	})

	hub := sentry.CurrentHub().Clone()
	hub.WithScope(func(scope *sentry.Scope) {
		scope.SetContext("log", sentry.Context(extras))
		hub.CaptureException(cause)
	})
}
