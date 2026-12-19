// Package dispatcher claims due batches and sends them.
package dispatcher

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/database"
	"github.com/karim549549/notification-ms/go/internal/delivery"
)

// Deliveries is what the dispatcher needs from the delivery package.
type Deliveries interface {
	Dequeue(ctx context.Context, limit int, lease time.Duration) ([]delivery.ClaimedBatch, error)
	Send(ctx context.Context, batch delivery.ClaimedBatch) (delivery.SendResult, error)
	MarkSent(ctx context.Context, id, providerMessageID string, sentAt time.Time) (bool, error)
	RecordFailure(ctx context.Context, id string, change delivery.FailureChange) (bool, error)
}

type Dispatcher struct {
	deliveries Deliveries
	settings   config.Dispatcher
	log        *slog.Logger
	now        func() time.Time
	sleep      func(time.Duration)
}

func New(deliveries Deliveries, settings config.Dispatcher, log *slog.Logger) *Dispatcher {
	return &Dispatcher{
		deliveries: deliveries,
		settings:   settings,
		log:        log,
		now:        time.Now,
		sleep:      time.Sleep,
	}
}

// Run starts the pollers and returns once they have all stopped. Cancel the
// context to stop: each poller finishes the round it is in first.
func (d *Dispatcher) Run(ctx context.Context) {
	d.log.Info("Started dispatcher pollers", "pollers", d.settings.Concurrency, "batchSize", d.settings.BatchSize)

	var pollers sync.WaitGroup
	for range d.settings.Concurrency {
		pollers.Go(func() { d.poll(ctx) })
	}
	pollers.Wait()
}

func (d *Dispatcher) poll(ctx context.Context) {
	for ctx.Err() == nil {
		claimed, err := d.ProcessBatch(ctx)
		if err != nil && ctx.Err() == nil {
			d.log.Error("Dispatcher round failed", "error", database.Sanitize(err))
		}
		// Keep going at full speed while there is work, and rest when idle
		// or after a failure.
		if claimed == 0 || err != nil {
			select {
			case <-ctx.Done():
			case <-time.After(d.settings.PollInterval):
			}
		}
	}
}

// ProcessBatch claims up to one batch worth of work, sends it, and returns how
// many batches it claimed.
func (d *Dispatcher) ProcessBatch(ctx context.Context) (int, error) {
	batches, err := d.deliveries.Dequeue(ctx, d.settings.BatchSize, d.settings.Lease)
	if err != nil {
		return 0, err
	}

	// A claimed batch is finished even when the service is shutting down:
	// dropping it would leave it leased until the lease expires.
	ctx = context.WithoutCancel(ctx)

	var sending sync.WaitGroup
	for _, batch := range batches {
		sending.Go(func() { d.deliver(ctx, batch) })
	}
	sending.Wait()
	return len(batches), nil
}

func (d *Dispatcher) deliver(ctx context.Context, batch delivery.ClaimedBatch) {
	result, err := d.deliveries.Send(ctx, batch)
	if err != nil {
		d.handleSendFailure(ctx, batch, err)
		return
	}
	d.recordSent(ctx, batch, result.ProviderMessageID, d.now(), 1)
}

// recordSent retries the write a few times: the email is already out, so
// losing this record would send it again after the lease expires.
func (d *Dispatcher) recordSent(ctx context.Context, batch delivery.ClaimedBatch, providerMessageID string, sentAt time.Time, attempt int) {
	_, err := d.deliveries.MarkSent(ctx, batch.ID, providerMessageID, sentAt)
	if err == nil {
		return
	}
	if attempt >= d.settings.RecordSentAttempts {
		d.log.Error("Sent batch could not be recorded",
			"error", database.Sanitize(err),
			"batchId", batch.ID, "requestId", batch.RequestID, "providerMessageId", providerMessageID)
		return
	}
	d.sleep(time.Duration(attempt) * time.Second)
	d.recordSent(ctx, batch, providerMessageID, sentAt, attempt+1)
}

func (d *Dispatcher) handleSendFailure(ctx context.Context, batch delivery.ClaimedBatch, sendErr error) {
	reason := sendErr.Error()
	now := d.now()
	decision := Decide(d.settings, batch.Attempts, delivery.IsPermanent(sendErr), now)

	change := delivery.FailureChange{Status: delivery.Pending, NextAttemptAt: decision.NextAttemptAt, LastError: reason}
	if decision.Dead {
		change.Status = delivery.Dead
		change.NextAttemptAt = now
	}

	if _, err := d.deliveries.RecordFailure(ctx, batch.ID, change); err != nil {
		d.log.Error("Batch outcome could not be recorded",
			"error", database.Sanitize(err), "batchId", batch.ID, "requestId", batch.RequestID)
		return
	}
	if decision.Dead {
		d.log.Error("Delivery batch is dead",
			"error", sendErr, "batchId", batch.ID, "requestId", batch.RequestID,
			"attempts", batch.Attempts, "reason", reason)
	}
}
