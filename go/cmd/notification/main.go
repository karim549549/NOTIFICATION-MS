// Command notification takes envelopes from RabbitMQ, stores them in Postgres
// and delivers them.
//
//	notification           run the service
//	notification migrate   apply database migrations, then exit
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/joho/godotenv"
	"golang.org/x/sync/errgroup"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/database"
	"github.com/karim549549/notification-ms/go/internal/delivery"
	"github.com/karim549549/notification-ms/go/internal/dispatcher"
	"github.com/karim549549/notification-ms/go/internal/health"
	"github.com/karim549549/notification-ms/go/internal/intake"
	"github.com/karim549549/notification-ms/go/internal/mail"
	"github.com/karim549549/notification-ms/go/internal/observability"
	"github.com/karim549549/notification-ms/go/internal/rabbit"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(args []string) error {
	// A .env file is a convenience for local work. Real environment variables
	// always win, and a missing file is fine.
	_ = godotenv.Load()

	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log, flush, err := observability.Setup(os.Stdout, cfg.Sentry)
	if err != nil {
		return err
	}
	defer flush()

	// SIGINT and SIGTERM cancel the context, which stops every component.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if len(args) > 0 && args[0] == "migrate" {
		if err := database.Migrate(ctx, cfg.Database); err != nil {
			return err
		}
		log.Info("Migrations applied")
		return nil
	}
	return serve(ctx, cfg, log)
}

func serve(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	pool, err := database.Connect(ctx, cfg.Database)
	if err != nil {
		return err
	}
	defer pool.Close()

	transports, err := transports(cfg, log)
	if err != nil {
		return err
	}
	deliveries, err := delivery.NewService(delivery.NewRepository(pool), transports)
	if err != nil {
		return err
	}
	consumer := rabbit.NewConsumer(cfg.RabbitMQ, intake.NewService(pool, deliveries, log), log)
	server := &http.Server{
		Addr:              net.JoinHostPort("", strconv.Itoa(cfg.Port)),
		Handler:           health.Handler(pool),
		ReadHeaderTimeout: 5 * time.Second,
	}

	// If one part fails, the group cancels the others.
	group, ctx := errgroup.WithContext(ctx)
	group.Go(func() error { return consumer.Run(ctx) })
	if cfg.Dispatcher.Enabled {
		group.Go(func() error {
			dispatcher.New(deliveries, cfg.Dispatcher, log).Run(ctx)
			return nil
		})
	}
	group.Go(func() error {
		log.Info("Listening", "port", cfg.Port)
		if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	})
	group.Go(func() error {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return server.Shutdown(shutdown)
	})

	err = group.Wait()
	log.Info("Stopped")
	return err
}

// transports connects every channel. SMS, WhatsApp and push have no provider
// yet, so they log the batch and send nothing, and so does email without
// SMTP_URL.
func transports(cfg config.Config, log *slog.Logger) (map[contracts.Channel]delivery.Transport, error) {
	byChannel := map[contracts.Channel]delivery.Transport{
		contracts.Email:    delivery.NewLoggingTransport(log, contracts.Email, 1),
		contracts.SMS:      delivery.NewLoggingTransport(log, contracts.SMS, 500),
		contracts.WhatsApp: delivery.NewLoggingTransport(log, contracts.WhatsApp, 500),
		contracts.Push:     delivery.NewLoggingTransport(log, contracts.Push, 500),
	}
	if cfg.Mail.SMTPURL == "" {
		return byChannel, nil
	}

	renderer, err := mail.NewRenderer()
	if err != nil {
		return nil, err
	}
	email, err := mail.NewTransport(cfg.Mail.From, cfg.Mail.SMTPURL, renderer)
	if err != nil {
		return nil, err
	}
	byChannel[contracts.Email] = email
	return byChannel, nil
}
