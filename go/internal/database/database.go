// Package database owns the connection pool, the migrations and the rules for
// reading Postgres errors.
package database

import (
	"context"
	"crypto/tls"
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/karim549549/notification-ms/go/internal/config"
)

//go:embed migrations/*.sql
var migrations embed.FS

// Connect opens a pool. Every connection gets the statement timeout, so a
// stuck query cannot hold a connection for ever.
func Connect(ctx context.Context, cfg config.Database) (*pgxpool.Pool, error) {
	poolConfig, err := poolConfig(cfg)
	if err != nil {
		return nil, err
	}
	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		return nil, fmt.Errorf("open database pool: %w", err)
	}
	return pool, nil
}

func poolConfig(cfg config.Database) (*pgxpool.Config, error) {
	poolConfig, err := pgxpool.ParseConfig("")
	if err != nil {
		return nil, fmt.Errorf("prepare database pool: %w", err)
	}
	connection := poolConfig.ConnConfig
	connection.Host = cfg.Host
	connection.Port = uint16(cfg.Port)
	connection.User = cfg.User
	connection.Password = cfg.Password
	connection.Database = cfg.Name
	connection.Fallbacks = nil
	connection.TLSConfig = nil
	if cfg.SSL {
		connection.TLSConfig = &tls.Config{ServerName: cfg.Host, MinVersion: tls.VersionTLS13}
	}
	connection.RuntimeParams["statement_timeout"] = fmt.Sprint(cfg.StatementTimeout.Milliseconds())
	poolConfig.MaxConns = int32(cfg.PoolMax)
	return poolConfig, nil
}

// Migrate applies every migration that has not run yet.
func Migrate(ctx context.Context, cfg config.Database) error {
	poolConfig, err := poolConfig(cfg)
	if err != nil {
		return err
	}
	db := stdlib.OpenDB(*poolConfig.ConnConfig)
	defer db.Close()
	return migrateUp(ctx, db)
}

func migrateUp(ctx context.Context, db *sql.DB) error {
	provider, err := goose.NewProvider(goose.DialectPostgres, db, mustSub(), goose.WithTableName("schema_migrations"))
	if err != nil {
		return fmt.Errorf("prepare migrations: %w", err)
	}
	if _, err := provider.Up(ctx); err != nil {
		return fmt.Errorf("apply migrations: %w", err)
	}
	return nil
}

// Sanitize rewrites a Postgres error so it can be logged. Postgres quotes
// the rejected values in its messages, and a duplicate key error would put a
// user's data into the logs, so only the code and the constraint are kept.
func Sanitize(err error) error {
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) {
		return err
	}
	constraint := pgErr.ConstraintName
	if constraint == "" {
		constraint = "none"
	}
	return fmt.Errorf("query failed (code %s, constraint %s)", pgErr.Code, constraint)
}

// IsPermanent reports whether retrying the same data can never help: class 22
// is invalid data and class 23 is a constraint violation. Anything else, such
// as a lost connection, deserves another try.
func IsPermanent(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && (strings.HasPrefix(pgErr.Code, "22") || strings.HasPrefix(pgErr.Code, "23"))
}

func mustSub() fs.FS {
	sub, err := fs.Sub(migrations, "migrations")
	if err != nil {
		panic(err)
	}
	return sub
}
