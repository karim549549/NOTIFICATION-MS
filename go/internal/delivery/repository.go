package delivery

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Repository struct {
	pool *pgxpool.Pool
}

func NewRepository(pool *pgxpool.Pool) *Repository {
	return &Repository{pool: pool}
}

// Insert adds batches inside the transaction that stored their request.
func (r *Repository) Insert(ctx context.Context, tx pgx.Tx, batches []NewBatch) error {
	if len(batches) == 0 {
		return nil
	}
	queued := &pgx.Batch{}
	for _, batch := range batches {
		var status *Status
		if batch.Sandbox {
			sandboxed := Sandboxed
			status = &sandboxed
		}
		queued.Queue(`
			INSERT INTO outbound_batch
				(request_id, channel, locale, priority, recipients, status, next_attempt_at)
			VALUES ($1, $2, $3, $4, $5, COALESCE($6::varchar, 'pending'), COALESCE($7::timestamptz, now()))`,
			batch.RequestID, batch.Channel, batch.Locale, batch.Priority, batch.Recipients, status, batch.NextAttemptAt)
	}

	results := tx.SendBatch(ctx, queued)
	for range batches {
		if _, err := results.Exec(); err != nil {
			_ = results.Close()
			return fmt.Errorf("insert outbound batch: %w", err)
		}
	}
	return results.Close()
}

// Claim hands out due work in one statement.
//
// The row lock lasts only for this statement. After it, the claim is the
// locked_until time: a network call can take a minute, and holding a
// transaction open that long would tie up connections. If a process dies
// mid-send, its lease expires and another dispatcher claims the batch.
func (r *Repository) Claim(ctx context.Context, channels []string, limit int, lease time.Duration) ([]ClaimedBatch, error) {
	rows, err := r.pool.Query(ctx, `
		WITH due AS (
			SELECT id FROM outbound_batch
			 WHERE channel = ANY($1)
			   AND ((status = 'pending' AND next_attempt_at <= now())
			     OR (status = 'sending' AND locked_until < now()))
			 ORDER BY priority DESC, next_attempt_at
			 LIMIT $2
			   FOR UPDATE SKIP LOCKED
		), claimed AS (
			UPDATE outbound_batch AS b
			   SET status = 'sending',
			       attempts = b.attempts + 1,
			       locked_until = now() + make_interval(secs => $3::double precision),
			       updated_at = now()
			  FROM due
			 WHERE b.id = due.id
			RETURNING b.id, b.request_id, b.channel, b.locale, b.priority, b.recipients, b.attempts
		)
		SELECT c.id::text, c.request_id::text, c.channel, c.locale, c.priority, c.recipients, c.attempts,
		       r.key, r.audience, r.data, r.attachments
		  FROM claimed c
		  JOIN notification_request r ON r.id = c.request_id
		 ORDER BY c.priority DESC`,
		channels, limit, lease.Seconds())
	if err != nil {
		return nil, fmt.Errorf("claim batches: %w", err)
	}

	claimed, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (ClaimedBatch, error) {
		var batch ClaimedBatch
		err := row.Scan(&batch.ID, &batch.RequestID, &batch.Channel, &batch.Locale, &batch.Priority,
			&batch.Recipients, &batch.Attempts, &batch.Key, &batch.Audience, &batch.Data, &batch.Attachments)
		return batch, err
	})
	if err != nil {
		return nil, fmt.Errorf("read claimed batches: %w", err)
	}
	return claimed, nil
}

// MarkSent records a success. It returns false when the batch is no longer
// being sent, for example because its lease expired and another dispatcher
// took over, so a late result cannot overwrite a newer one.
func (r *Repository) MarkSent(ctx context.Context, id, providerMessageID string, sentAt time.Time) (bool, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE outbound_batch
		   SET status = 'sent', provider_message_id = $2, sent_at = $3,
		       locked_until = NULL, last_error = NULL, updated_at = now()
		 WHERE id = $1 AND status = 'sending'`,
		id, providerMessageID, sentAt)
	if err != nil {
		return false, fmt.Errorf("mark batch sent: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}

// RecordFailure puts a batch back to pending with a later time, or marks it
// dead. Like MarkSent, it only touches a batch that is still being sent.
func (r *Repository) RecordFailure(ctx context.Context, id string, change FailureChange) (bool, error) {
	tag, err := r.pool.Exec(ctx, `
		UPDATE outbound_batch
		   SET status = $2, next_attempt_at = $3, last_error = $4,
		       locked_until = NULL, updated_at = now()
		 WHERE id = $1 AND status = 'sending'`,
		id, change.Status, change.NextAttemptAt, change.LastError)
	if err != nil {
		return false, fmt.Errorf("record batch failure: %w", err)
	}
	return tag.RowsAffected() > 0, nil
}
