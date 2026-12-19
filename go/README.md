# Go implementation

The design and the reasons for it are in the [main README](../README.md). This page shows how it is written in Go.

## Run

Requires Go 1.27. Start the services from the repository root with `docker compose up -d`, then in this folder:

```bash
cp .env.example .env
go run ./cmd/notification migrate
go run ./cmd/notification
```

The service reads a `.env` file when there is one. Real environment variables always win.

It uses its own database (`notifications_go`) and queues (`…-go`), so it can run next to the TypeScript version. Set `DISPATCHER_ENABLED=true` to send queued notifications. Without `SMTP_URL`, emails are only logged. Sent emails appear at http://localhost:8025, and the health checks are on port 3001.

## Tests

```bash
go test ./...
```

The unit tests need nothing running. The Postgres tests skip themselves unless a database is named:

```bash
TEST_PG_DB=notifications_go go test ./...
```

Two tests keep the Go code in step with [spec](../spec): one compares the notifications in [contracts](internal/contracts) with `spec/notifications.json`, and one checks that the embedded copy of the envelope schema is identical to `spec/envelope.schema.json`.

## Choices

| Technology | Why |
|---|---|
| Standard library first | `net/http`, `log/slog`, `html/template`, `encoding/json` and `context` cover most of the service |
| `pgx` | The standard PostgreSQL driver for Go, with its own pool and transactions |
| No ORM | The queries that matter are hand-written SQL, see below |
| `goose` | Plain SQL migrations, embedded in the binary |
| `amqp091-go` | The official RabbitMQ client |
| `jsonschema` | Validates messages against the same schema file as the spec |
| `go-mail` | A maintained SMTP client; the standard `net/smtp` is frozen |
| `sentry-go` | Error reporting |
| `errgroup` | Runs the consumer, dispatcher and HTTP server together and stops them together |

## How the layout works

```
cmd/notification/   main: wires everything together, nothing else
internal/
  contracts/        which notifications exist and who may receive them
  envelope/         decoding and validating a message
  rabbit/           the consumer, retry queues and the dead-letter queue
  intake/           storing a message in one transaction
  notifications/    the request table
  delivery/         batches, the claim query, one interface per channel
  dispatcher/       the loops that send due batches
  mail/             templates and the SMTP transport
  health/           the two HTTP endpoints
  database/         the pool, migrations and error rules
  config/           environment variables
  observability/    logging and Sentry
```

Packages follow what the code does, not a layer such as "services" or "handlers". `internal/` stops other modules from importing them.

## Differences from the NestJS version, and why

### No dependency injection container

Each part receives what it needs as a plain argument, and [main.go](cmd/notification/main.go) builds them in order. There are no decorators or modules.

```go
deliveries, err := delivery.NewService(delivery.NewRepository(pool), transports)
consumer := rabbit.NewConsumer(cfg.RabbitMQ, intake.NewService(pool, deliveries, log), log)
```

**Why:** the wiring is ordinary code that you can read from top to bottom.

### Small interfaces, declared where they are used

The consumer needs only `Ingest`, and the dispatcher needs four methods. Each declares its own interface, so tests pass a few lines of fake instead of a framework mock.

```go
type Ingester interface {
	Ingest(ctx context.Context, message *envelope.Envelope) error
}
```

### Errors are values

A function returns an `error` and the caller decides. The permanent failures are sentinel errors you test with `errors.Is`:

```go
case errors.Is(err, envelope.ErrSchema):
	return failure{permanent: true, reason: "schema-validation"}
case errors.Is(err, envelope.ErrMalformed), errors.Is(err, envelope.ErrInvalid), database.IsPermanent(err):
	return failure{permanent: true, reason: "permanent-failure"}
```

The NestJS version does the same with `instanceof` on exception classes.

### SQL, without an ORM

The claim query is the heart of the service and is written as SQL, with `pgx` filling the parameters:

```go
WITH due AS (
    SELECT id FROM outbound_batch
     WHERE channel = ANY($1)
       AND ((status = 'pending' AND next_attempt_at <= now())
         OR (status = 'sending' AND locked_until < now()))
     ORDER BY priority DESC, next_attempt_at
     LIMIT $2
       FOR UPDATE SKIP LOCKED
), claimed AS (
    UPDATE outbound_batch AS b SET status = 'sending', attempts = b.attempts + 1, ...
```

**Why:** an ORM adds a second language between you and the one statement that has to be exactly right. `sqlc`, which generates typed Go from SQL files, would be the next step.

**Trade-off:** a typo in a column name is found when the query runs, not when the code compiles. The Postgres tests cover every query.

### Goroutines instead of timers

The dispatcher is a loop per poller, and a message is handled in its own goroutine. Nothing is scheduled with `setTimeout`.

```go
for range d.settings.Concurrency {
	pollers.Go(func() { d.poll(ctx) })
}
```

### Stopping cleanly with `context`

`SIGINT` and `SIGTERM` cancel one context, and every part watches it. The consumer stops taking messages, and the dispatcher stops claiming. Work that was already taken is finished with `context.WithoutCancel`, because dropping a claimed batch would leave it leased until the lease expires.

### Reconnecting is written by hand

The NestJS version relies on `amqp-connection-manager` to reconnect. `amqp091-go` does not, so [`Run`](internal/rabbit/consumer.go) opens a connection, serves it until it is lost, waits with a growing pause (1 second up to 30), and starts again.

### One binary

`go build` produces one file that contains the migrations (`go:embed`) and the email templates. The Docker image is about 37 MB, and it starts in milliseconds.

`notification migrate` applies the migrations and exits; without an argument it runs the service.

### Database TLS is 1.3 only

With `PG_SSL=true` the connection requires TLS 1.3. A Postgres server that only offers TLS 1.2 will be refused.
