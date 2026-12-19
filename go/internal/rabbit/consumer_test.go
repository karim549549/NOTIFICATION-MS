package rabbit

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

type fakeIngester struct {
	err    error
	called int
}

func (f *fakeIngester) Ingest(context.Context, *envelope.Envelope) error {
	f.called++
	return f.err
}

type published struct {
	queue   string
	message amqp.Publishing
}

type fakePublisher struct {
	err  error
	sent []published
}

func (f *fakePublisher) publish(_ context.Context, queue string, message amqp.Publishing) error {
	if f.err != nil {
		return f.err
	}
	f.sent = append(f.sent, published{queue, message})
	return nil
}

// fakeAcknowledger records what the consumer told the broker.
type fakeAcknowledger struct {
	acked, nacked, requeued int
}

func (f *fakeAcknowledger) Ack(uint64, bool) error { f.acked++; return nil }
func (f *fakeAcknowledger) Nack(_ uint64, _ bool, requeue bool) error {
	f.nacked++
	if requeue {
		f.requeued++
	}
	return nil
}
func (f *fakeAcknowledger) Reject(uint64, bool) error { return nil }

const validBody = `{
  "messageId": "6f1f6f0e-5a49-4a43-9f3a-0f5f0a1f2b3c",
  "key": "order_confirmed",
  "occurredAt": "2026-12-13T10:00:00Z",
  "settings": {"priority": 500, "sandbox": false},
  "audiences": {"customer": {"data": {}, "recipients": {"email": [{"to": "a@example.test", "locale": "en"}]}}}
}`

type fixture struct {
	consumer *Consumer
	ingester *fakeIngester
	out      *fakePublisher
	broker   *fakeAcknowledger
}

func newFixture() *fixture {
	ingester := &fakeIngester{}
	settings := config.RabbitMQ{
		Queue:       "queue",
		RetryDelays: []time.Duration{30 * time.Second, 5 * time.Minute, 30 * time.Minute},
	}
	return &fixture{
		consumer: NewConsumer(settings, ingester, slog.New(slog.NewTextHandler(io.Discard, nil))),
		ingester: ingester,
		out:      &fakePublisher{},
		broker:   &fakeAcknowledger{},
	}
}

func (f *fixture) deliver(body string, headers amqp.Table) amqp.Delivery {
	delivery := amqp.Delivery{
		Acknowledger: f.broker,
		Body:         []byte(body),
		Headers:      headers,
		MessageId:    "broker-message",
		ContentType:  "application/json",
	}
	f.consumer.handle(context.Background(), delivery, f.out)
	return delivery
}

func TestStoresThenAcknowledges(t *testing.T) {
	f := newFixture()
	f.deliver(validBody, nil)
	if f.ingester.called != 1 || f.broker.acked != 1 || len(f.out.sent) != 0 {
		t.Fatalf("called=%d acked=%d sent=%d", f.ingester.called, f.broker.acked, len(f.out.sent))
	}
}

func TestRoutesFailures(t *testing.T) {
	tests := []struct {
		name        string
		body        string
		ingestError error
		attempt     any
		queue       string
		nextAttempt any
	}{
		{"temporary failure retries", validBody, errors.New("database down"), int32(1), "queue.retry.30000", int32(2)},
		{"second attempt waits longer", validBody, errors.New("down"), int32(2), "queue.retry.300000", int32(3)},
		{"third attempt waits longest", validBody, errors.New("down"), int32(3), "queue.retry.1800000", int32(4)},
		{"retries used up", validBody, errors.New("down"), int32(4), "queue-dlq", nil},
		{"no header starts at one", validBody, errors.New("down"), nil, "queue.retry.30000", int32(2)},
		{"invalid header starts at one", validBody, errors.New("down"), "2", "queue.retry.30000", int32(2)},
		{"bad json is permanent", `{ "secret@example.test":`, nil, int32(1), "queue-dlq", nil},
		{"schema failure is permanent", `{}`, nil, int32(1), "queue-dlq", nil},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			f := newFixture()
			f.ingester.err = test.ingestError
			headers := amqp.Table{"trace": "trace"}
			if test.attempt != nil {
				headers[attemptHeader] = test.attempt
			}
			original := f.deliver(test.body, headers)

			if len(f.out.sent) != 1 {
				t.Fatalf("published %d messages", len(f.out.sent))
			}
			sent := f.out.sent[0]
			if sent.queue != test.queue {
				t.Errorf("queue = %s, want %s", sent.queue, test.queue)
			}
			if got := sent.message.Headers[attemptHeader]; got != test.nextAttempt {
				t.Errorf("x-attempt = %v, want %v", got, test.nextAttempt)
			}
			if sent.message.Headers["trace"] != "trace" || sent.message.DeliveryMode != amqp.Persistent {
				t.Errorf("headers or persistence lost: %+v", sent.message)
			}
			if string(sent.message.Body) != test.body || sent.message.MessageId != "broker-message" {
				t.Error("body or properties were not kept")
			}
			if _, kept := original.Headers[attemptHeader]; test.attempt != nil && !kept {
				t.Error("the original headers were modified")
			}
			if f.broker.acked != 1 || f.broker.nacked != 0 {
				t.Errorf("acked=%d nacked=%d", f.broker.acked, f.broker.nacked)
			}
		})
	}
}

func TestPermanentDatabaseFailureIsNotRetried(t *testing.T) {
	// A constraint violation arrives wrapped, as it does from the repository.
	f := newFixture()
	f.ingester.err = errors.New("plain failure")
	f.deliver(validBody, amqp.Table{attemptHeader: int32(1)})
	if f.out.sent[0].queue != "queue.retry.30000" {
		t.Fatalf("a plain error should retry, went to %s", f.out.sent[0].queue)
	}
}

func TestRequeuesWhenThePublishFails(t *testing.T) {
	f := newFixture()
	f.ingester.err = errors.New("offline")
	f.out.err = errors.New("channel closed")
	f.deliver(validBody, nil)
	if f.broker.acked != 0 || f.broker.requeued != 1 {
		t.Fatalf("acked=%d requeued=%d: the original must stay on the queue", f.broker.acked, f.broker.requeued)
	}
}

func TestAttemptOf(t *testing.T) {
	tests := map[string]struct {
		headers amqp.Table
		want    int
	}{
		"missing":  {nil, 1},
		"int32":    {amqp.Table{attemptHeader: int32(3)}, 3},
		"int64":    {amqp.Table{attemptHeader: int64(2)}, 2},
		"zero":     {amqp.Table{attemptHeader: int32(0)}, 1},
		"negative": {amqp.Table{attemptHeader: int32(-1)}, 1},
		"string":   {amqp.Table{attemptHeader: "2"}, 1},
		"float":    {amqp.Table{attemptHeader: 1.5}, 1},
		"bool":     {amqp.Table{attemptHeader: true}, 1},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			if got := attemptOf(test.headers); got != test.want {
				t.Errorf("attemptOf = %d, want %d", got, test.want)
			}
		})
	}
}

func TestRetryPolicy(t *testing.T) {
	policy := retryPolicy{delays: []time.Duration{time.Second, time.Minute}}
	if got := policy.decide(1, false); got.dead || got.delay != time.Second {
		t.Errorf("attempt 1: %+v", got)
	}
	if got := policy.decide(2, false); got.dead || got.delay != time.Minute {
		t.Errorf("attempt 2: %+v", got)
	}
	if !policy.decide(3, false).dead || !policy.decide(1, true).dead {
		t.Error("exhausted or permanent must be dead")
	}
}

func TestClassify(t *testing.T) {
	if got := classify(envelope.ErrSchema); !got.permanent || got.reason != "schema-validation" {
		t.Errorf("schema: %+v", got)
	}
	if got := classify(errors.Join(envelope.ErrInvalid, errors.New("detail"))); !got.permanent || got.reason != "permanent-failure" {
		t.Errorf("invalid: %+v", got)
	}
	if got := classify(errors.New("down")); got.permanent || got.reason != "intake-failure" {
		t.Errorf("temporary: %+v", got)
	}
}

func TestRedactDropsProducerValues(t *testing.T) {
	err := redact(errors.Join(envelope.ErrInvalid, errors.New("unknown key secret@example.test")))
	if strings.Contains(err.Error(), "secret@example.test") {
		t.Fatalf("redacted error still leaks: %v", err)
	}
}

func TestHeadersForDoesNotMutate(t *testing.T) {
	original := amqp.Table{attemptHeader: int32(1), "a": "b"}
	copied := headersFor(original, 2)
	if copied[attemptHeader] != int32(2) || original[attemptHeader] != int32(1) {
		t.Fatalf("original=%v copied=%v", original, copied)
	}
	if _, present := headersFor(original, 0)[attemptHeader]; present {
		t.Fatal("attempt 0 must leave the header out")
	}
}
