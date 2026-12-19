package intake_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/database"
	"github.com/karim549549/notification-ms/go/internal/delivery"
	"github.com/karim549549/notification-ms/go/internal/envelope"
	"github.com/karim549549/notification-ms/go/internal/intake"
	"github.com/karim549549/notification-ms/go/internal/testdb"
)

const message = `{
  "messageId": "6f1f6f0e-5a49-4a43-9f3a-0f5f0a1f2b3c",
  "key": "order_confirmed",
  "occurredAt": "2026-12-13T10:00:00Z",
  "settings": {"priority": 700, "sandbox": false},
  "audiences": {
    "customer": {
      "data": {"orderNumber": "A-100", "total": "10.00", "link": "https://example.test/o"},
      "recipients": {
        "email": [
          {"to": "Customer@Example.test", "locale": "en"},
          {"to": "customer@example.test", "locale": "en", "data": {"total": "99"}},
          {"to": "other@example.test", "locale": "ar"}
        ],
        "push": [{"to": "device-1", "locale": "en"}]
      }
    },
    "merchant": {
      "data": {"orderNumber": "A-100", "total": "10.00", "link": "https://example.test/m"},
      "recipients": {"email": [{"to": "shop@example.test", "locale": "en"}]}
    }
  }
}`

func setup(t *testing.T) (*pgxpool.Pool, *intake.Service, *delivery.Service) {
	t.Helper()
	pool := testdb.Open(t)
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	transports := map[contracts.Channel]delivery.Transport{
		contracts.Email:    delivery.NewLoggingTransport(log, contracts.Email, 1),
		contracts.SMS:      delivery.NewLoggingTransport(log, contracts.SMS, 500),
		contracts.WhatsApp: delivery.NewLoggingTransport(log, contracts.WhatsApp, 500),
		contracts.Push:     delivery.NewLoggingTransport(log, contracts.Push, 500),
	}
	deliveries, err := delivery.NewService(delivery.NewRepository(pool), transports)
	if err != nil {
		t.Fatal(err)
	}
	return pool, intake.NewService(pool, deliveries, log), deliveries
}

func parse(t *testing.T, body string) *envelope.Envelope {
	t.Helper()
	parsed, err := envelope.Parse([]byte(body))
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

func count(t *testing.T, pool *pgxpool.Pool, query string, args ...any) int {
	t.Helper()
	var total int
	if err := pool.QueryRow(context.Background(), query, args...).Scan(&total); err != nil {
		t.Fatal(err)
	}
	return total
}

func TestStoresOneRequestPerAudienceAndBatchesPerChannel(t *testing.T) {
	pool, service, _ := setup(t)
	if err := service.Ingest(context.Background(), parse(t, message)); err != nil {
		t.Fatal(err)
	}

	if got := count(t, pool, "SELECT count(*) FROM notification_request"); got != 2 {
		t.Errorf("requests = %d, want 2 (customer and merchant)", got)
	}
	// Customer email: one batch per recipient, because email carries one
	// address per batch, and the duplicate address is sent once. Plus one
	// push batch and one merchant email.
	if got := count(t, pool, "SELECT count(*) FROM outbound_batch WHERE channel = 'email'"); got != 3 {
		t.Errorf("email batches = %d, want 3", got)
	}
	if got := count(t, pool, "SELECT count(*) FROM outbound_batch WHERE channel = 'push'"); got != 1 {
		t.Errorf("push batches = %d, want 1", got)
	}
	if got := count(t, pool, `SELECT count(*) FROM outbound_batch WHERE recipients @> '[{"address": "customer@example.test"}]'`); got != 1 {
		t.Errorf("customer address stored %d times, want once and lower-cased", got)
	}
	if got := count(t, pool, `SELECT count(*) FROM outbound_batch WHERE priority = 700 AND status = 'pending'`); got != 4 {
		t.Errorf("pending batches with priority 700 = %d, want 4", got)
	}
}

func TestRedeliveryIsSkipped(t *testing.T) {
	pool, service, _ := setup(t)
	body := parse(t, message)
	for range 3 {
		if err := service.Ingest(context.Background(), body); err != nil {
			t.Fatal(err)
		}
	}
	if got := count(t, pool, "SELECT count(*) FROM notification_request"); got != 2 {
		t.Errorf("requests = %d after redelivery", got)
	}
	if got := count(t, pool, "SELECT count(*) FROM outbound_batch"); got != 4 {
		t.Errorf("batches = %d after redelivery, want 4", got)
	}
}

func TestTwoInstancesHandlingTheSameMessage(t *testing.T) {
	pool, service, _ := setup(t)
	body := parse(t, message)

	var group sync.WaitGroup
	for range 8 {
		group.Go(func() {
			if err := service.Ingest(context.Background(), body); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()

	if got := count(t, pool, "SELECT count(*) FROM outbound_batch"); got != 4 {
		t.Errorf("batches = %d, want 4: concurrent intake must not duplicate work", got)
	}
}

func TestSandboxIsStoredButNeverClaimed(t *testing.T) {
	pool, service, deliveries := setup(t)
	sandboxed := parse(t, message)
	sandboxed.Settings.Sandbox = true
	if err := service.Ingest(context.Background(), sandboxed); err != nil {
		t.Fatal(err)
	}
	if got := count(t, pool, "SELECT count(*) FROM outbound_batch WHERE status = 'sandboxed'"); got != 4 {
		t.Errorf("sandboxed batches = %d, want 4", got)
	}
	claimed, err := deliveries.Dequeue(context.Background(), 10, time.Minute)
	if err != nil || len(claimed) != 0 {
		t.Fatalf("claimed %d sandbox batches (err %v)", len(claimed), err)
	}
}

func TestScheduledBatchesWaitUntilDue(t *testing.T) {
	_, service, deliveries := setup(t)
	later := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	body := parse(t, message)
	body.Audiences[contracts.Merchant] = nil
	body.Audiences[contracts.Customer].Recipients = map[contracts.Channel][]envelope.Recipient{
		contracts.Email: {{To: "later@example.test", Locale: "en"}},
	}
	due, _ := time.Parse(time.RFC3339, later)
	body.Audiences[contracts.Customer].SendAt = &due
	if err := service.Ingest(context.Background(), body); err != nil {
		t.Fatal(err)
	}
	claimed, err := deliveries.Dequeue(context.Background(), 10, time.Minute)
	if err != nil || len(claimed) != 0 {
		t.Fatalf("claimed %d scheduled batches early (err %v)", len(claimed), err)
	}
}

func TestClaimOrdersByPriorityAndLeasesWork(t *testing.T) {
	pool, service, deliveries := setup(t)
	ctx := context.Background()

	low := parse(t, message)
	low.MessageID = "11111111-1111-4111-8111-111111111111"
	low.Settings.Priority = 100
	high := parse(t, message)
	high.MessageID = "22222222-2222-4222-8222-222222222222"
	high.Settings.Priority = 900
	for _, body := range []*envelope.Envelope{low, high} {
		if err := service.Ingest(ctx, body); err != nil {
			t.Fatal(err)
		}
	}

	claimed, err := deliveries.Dequeue(ctx, 2, 2*time.Minute)
	if err != nil || len(claimed) != 2 {
		t.Fatalf("claimed %d (err %v)", len(claimed), err)
	}
	for _, batch := range claimed {
		if batch.Priority != 900 || batch.Attempts != 1 || batch.Key != "order_confirmed" {
			t.Errorf("unexpected batch: %+v", batch)
		}
	}

	// Leased batches are not handed out again while the lease holds.
	again, err := deliveries.Dequeue(ctx, 20, 2*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	for _, batch := range again {
		if batch.ID == claimed[0].ID || batch.ID == claimed[1].ID {
			t.Fatal("a leased batch was claimed twice")
		}
	}

	// An expired lease can be claimed again, and counts as another attempt.
	if _, err := pool.Exec(ctx, "UPDATE outbound_batch SET locked_until = now() - interval '1 second' WHERE id = $1", claimed[0].ID); err != nil {
		t.Fatal(err)
	}
	reclaimed, err := deliveries.Dequeue(ctx, 20, time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, batch := range reclaimed {
		if batch.ID == claimed[0].ID {
			found = true
			if batch.Attempts != 2 {
				t.Errorf("attempts = %d, want 2", batch.Attempts)
			}
		}
	}
	if !found {
		t.Fatal("the expired lease was not claimed again")
	}
}

func TestOnlyASendingBatchCanBeFinished(t *testing.T) {
	pool, service, deliveries := setup(t)
	ctx := context.Background()
	if err := service.Ingest(ctx, parse(t, message)); err != nil {
		t.Fatal(err)
	}
	claimed, err := deliveries.Dequeue(ctx, 1, time.Minute)
	if err != nil || len(claimed) != 1 {
		t.Fatalf("claimed %d (err %v)", len(claimed), err)
	}
	id := claimed[0].ID

	if ok, err := deliveries.MarkSent(ctx, id, "provider-1", time.Now()); err != nil || !ok {
		t.Fatalf("first MarkSent = %v, %v", ok, err)
	}
	if ok, _ := deliveries.MarkSent(ctx, id, "provider-2", time.Now()); ok {
		t.Error("a sent batch was marked sent again")
	}
	change := delivery.FailureChange{Status: delivery.Dead, NextAttemptAt: time.Now(), LastError: "late"}
	if ok, _ := deliveries.RecordFailure(ctx, id, change); ok {
		t.Error("a sent batch was marked as failed")
	}
	var status, provider string
	if err := pool.QueryRow(ctx, "SELECT status, provider_message_id FROM outbound_batch WHERE id = $1", id).Scan(&status, &provider); err != nil {
		t.Fatal(err)
	}
	if status != "sent" || provider != "provider-1" {
		t.Errorf("status=%s provider=%s", status, provider)
	}
}

func TestInvalidDataIsAPermanentDatabaseError(t *testing.T) {
	_, service, _ := setup(t)
	body := parse(t, message)
	body.MessageID = "not-a-uuid"
	err := service.Ingest(context.Background(), body)
	if err == nil || !database.IsPermanent(err) {
		t.Fatalf("error = %v, want a class 22 error", err)
	}
	if errors.Is(err, context.Canceled) {
		t.Fatal("unexpected cancellation")
	}
}
