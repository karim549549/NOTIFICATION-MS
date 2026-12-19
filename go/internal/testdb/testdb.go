// Package testdb opens a real Postgres for integration tests. Tests skip
// themselves unless TEST_PG_DB names a database, so a plain `go test ./...`
// works without Docker.
package testdb

import (
	"context"
	"os"
	"strconv"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/database"
)

// Open migrates the database and empties both tables.
func Open(t *testing.T) *pgxpool.Pool {
	t.Helper()
	name := os.Getenv("TEST_PG_DB")
	if name == "" {
		t.Skip("set TEST_PG_DB (for example notifications_go) to run the Postgres tests")
	}
	port, _ := strconv.Atoi(env("TEST_PG_PORT", "5432"))
	cfg := config.Database{
		Host:             env("TEST_PG_HOST", "localhost"),
		Port:             port,
		User:             env("TEST_PG_USER", "postgres"),
		Password:         env("TEST_PG_PASSWORD", "postgres"),
		Name:             name,
		PoolMax:          10,
		StatementTimeout: 10 * time.Second,
	}

	ctx := context.Background()
	if err := database.Migrate(ctx, cfg); err != nil {
		t.Fatal(err)
	}
	pool, err := database.Connect(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := pool.Exec(ctx, "TRUNCATE outbound_batch, notification_request"); err != nil {
		t.Fatal(err)
	}
	return pool
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
