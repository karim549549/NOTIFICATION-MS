package dispatcher

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/delivery"
)

var settings = config.Dispatcher{
	BatchSize:          10,
	Lease:              2 * time.Minute,
	RecordSentAttempts: 3,
	RetryMaxAttempts:   6,
	RetryBaseDelay:     30 * time.Second,
	RetryMaxDelay:      30 * time.Minute,
}

func TestDecide(t *testing.T) {
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, time.UTC)
	tests := []struct {
		attempts  int
		permanent bool
		dead      bool
		delay     time.Duration
	}{
		{1, false, false, 30 * time.Second},
		{2, false, false, time.Minute},
		{3, false, false, 2 * time.Minute},
		{5, false, false, 8 * time.Minute},
		{6, false, true, 0},
		{1, true, true, 0},
	}
	for _, test := range tests {
		got := Decide(settings, test.attempts, test.permanent, now)
		if got.Dead != test.dead {
			t.Errorf("attempt %d permanent=%v: dead = %v", test.attempts, test.permanent, got.Dead)
		}
		if !test.dead && !got.NextAttemptAt.Equal(now.Add(test.delay)) {
			t.Errorf("attempt %d: next = %v, want +%v", test.attempts, got.NextAttemptAt.Sub(now), test.delay)
		}
	}
}

func TestDecideCapsTheDelay(t *testing.T) {
	long := settings
	long.RetryMaxAttempts = 50
	now := time.Now()
	got := Decide(long, 20, false, now)
	if got.NextAttemptAt.Sub(now) != 30*time.Minute {
		t.Fatalf("delay = %v, want the 30 minute cap", got.NextAttemptAt.Sub(now))
	}
}

type fakeDeliveries struct {
	mu          sync.Mutex
	batches     []delivery.ClaimedBatch
	sendErr     error
	markErrs    []error
	marks       int
	failures    []delivery.FailureChange
	sentBatches int
}

func (f *fakeDeliveries) Dequeue(context.Context, int, time.Duration) ([]delivery.ClaimedBatch, error) {
	return f.batches, nil
}

func (f *fakeDeliveries) Send(context.Context, delivery.ClaimedBatch) (delivery.SendResult, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sentBatches++
	return delivery.SendResult{ProviderMessageID: "provider-1"}, f.sendErr
}

func (f *fakeDeliveries) MarkSent(context.Context, string, string, time.Time) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.marks++
	if len(f.markErrs) >= f.marks {
		return false, f.markErrs[f.marks-1]
	}
	return true, nil
}

func (f *fakeDeliveries) RecordFailure(_ context.Context, _ string, change delivery.FailureChange) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failures = append(f.failures, change)
	return true, nil
}

func newDispatcher(f *fakeDeliveries) *Dispatcher {
	d := New(f, settings, slog.New(slog.NewTextHandler(io.Discard, nil)))
	d.sleep = func(time.Duration) {}
	return d
}

func TestSuccessIsRecorded(t *testing.T) {
	f := &fakeDeliveries{batches: []delivery.ClaimedBatch{{ID: "1", Attempts: 1}}}
	claimed, err := newDispatcher(f).ProcessBatch(context.Background())
	if err != nil || claimed != 1 || f.marks != 1 || len(f.failures) != 0 {
		t.Fatalf("claimed=%d err=%v marks=%d failures=%d", claimed, err, f.marks, len(f.failures))
	}
}

func TestTemporaryFailureGoesBackToPending(t *testing.T) {
	f := &fakeDeliveries{batches: []delivery.ClaimedBatch{{ID: "1", Attempts: 1}}, sendErr: errors.New("timeout")}
	newDispatcher(f).ProcessBatch(context.Background())
	if len(f.failures) != 1 || f.failures[0].Status != delivery.Pending || f.failures[0].LastError != "timeout" {
		t.Fatalf("failures = %+v", f.failures)
	}
}

func TestPermanentFailureIsDead(t *testing.T) {
	f := &fakeDeliveries{
		batches: []delivery.ClaimedBatch{{ID: "1", Attempts: 1}},
		sendErr: &delivery.PermanentError{Reason: "rejected"},
	}
	newDispatcher(f).ProcessBatch(context.Background())
	if len(f.failures) != 1 || f.failures[0].Status != delivery.Dead {
		t.Fatalf("failures = %+v", f.failures)
	}
}

func TestLastAttemptIsDead(t *testing.T) {
	f := &fakeDeliveries{batches: []delivery.ClaimedBatch{{ID: "1", Attempts: 6}}, sendErr: errors.New("timeout")}
	newDispatcher(f).ProcessBatch(context.Background())
	if f.failures[0].Status != delivery.Dead {
		t.Fatalf("status = %s", f.failures[0].Status)
	}
}

func TestRecordingASentBatchIsRetried(t *testing.T) {
	f := &fakeDeliveries{
		batches:  []delivery.ClaimedBatch{{ID: "1", Attempts: 1}},
		markErrs: []error{errors.New("connection reset"), errors.New("connection reset")},
	}
	newDispatcher(f).ProcessBatch(context.Background())
	if f.marks != 3 || f.sentBatches != 1 {
		t.Fatalf("marks=%d sends=%d: the email must go out once and be recorded until it works", f.marks, f.sentBatches)
	}
}

func TestRecordingStopsAfterTheConfiguredAttempts(t *testing.T) {
	f := &fakeDeliveries{
		batches:  []delivery.ClaimedBatch{{ID: "1", Attempts: 1}},
		markErrs: []error{errors.New("a"), errors.New("b"), errors.New("c"), errors.New("d")},
	}
	newDispatcher(f).ProcessBatch(context.Background())
	if f.marks != 3 {
		t.Fatalf("marks = %d, want 3", f.marks)
	}
}

func TestShutdownStillFinishesClaimedBatches(t *testing.T) {
	f := &fakeDeliveries{batches: []delivery.ClaimedBatch{{ID: "1", Attempts: 1}}}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	// Dequeue ignores the context in this fake, as a query that already
	// returned would. The claimed batch must still be sent and recorded.
	if _, err := newDispatcher(f).ProcessBatch(ctx); err != nil || f.marks != 1 {
		t.Fatalf("err=%v marks=%d", err, f.marks)
	}
}
