// Package rabbit takes envelopes from RabbitMQ and decides what happens to
// the ones that fail.
package rabbit

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/karim549549/notification-ms/go/internal/config"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

const attemptHeader = "x-attempt"

// Ingester stores a validated envelope.
type Ingester interface {
	Ingest(ctx context.Context, message *envelope.Envelope) error
}

// publisher sends a message and waits for the broker to confirm it.
type publisher interface {
	publish(ctx context.Context, queue string, message amqp.Publishing) error
}

type Consumer struct {
	settings config.RabbitMQ
	ingester Ingester
	policy   retryPolicy
	log      *slog.Logger
}

func NewConsumer(settings config.RabbitMQ, ingester Ingester, log *slog.Logger) *Consumer {
	return &Consumer{
		settings: settings,
		ingester: ingester,
		policy:   retryPolicy{delays: settings.RetryDelays},
		log:      log,
	}
}

func (c *Consumer) deadLetterQueue() string { return c.settings.Queue + "-dlq" }

func (c *Consumer) retryQueue(delay time.Duration) string {
	return fmt.Sprintf("%s.retry.%d", c.settings.Queue, delay.Milliseconds())
}

// Run consumes until the context is cancelled. When the connection drops it
// waits, with a growing pause, and connects again.
func (c *Consumer) Run(ctx context.Context) error {
	const (
		firstPause = time.Second
		longest    = 30 * time.Second
	)
	pause := firstPause
	for {
		started := time.Now()
		err := c.serve(ctx)
		if ctx.Err() != nil {
			return nil
		}
		if time.Since(started) > longest {
			pause = firstPause
		}
		c.log.Warn("RabbitMQ disconnected", "reason", err.Error(), "retryIn", pause.String())

		select {
		case <-ctx.Done():
			return nil
		case <-time.After(pause):
		}
		pause = min(pause*2, longest)
	}
}

// serve holds one connection until it is lost or the context is cancelled.
func (c *Consumer) serve(ctx context.Context) error {
	connection, err := amqp.DialConfig(c.settings.URI, amqp.Config{
		Heartbeat: 10 * time.Second,
		Locale:    "en_US",
		Dial:      amqp.DefaultDial(10 * time.Second),
	})
	if err != nil {
		return errors.New("connection failed")
	}
	defer connection.Close()
	lost := connection.NotifyClose(make(chan *amqp.Error, 1))

	channel, err := connection.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}
	// Publishing the retry copy must be confirmed before the original is
	// acknowledged.
	if err := channel.Confirm(false); err != nil {
		return fmt.Errorf("enable publisher confirms: %w", err)
	}
	if err := c.declareQueues(channel); err != nil {
		return err
	}
	if err := channel.Qos(c.settings.Prefetch, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}

	tag := "notification-" + uuid.NewString()
	deliveries, err := channel.Consume(c.settings.Queue, tag, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume: %w", err)
	}
	c.log.Info("Consuming envelope queue", "queue", c.settings.Queue, "prefetch", c.settings.Prefetch)

	out := &channelPublisher{channel: channel}
	var handling sync.WaitGroup
	defer handling.Wait()

	for {
		select {
		case <-ctx.Done():
			// Stop taking new messages, then let the ones in progress finish.
			_ = channel.Cancel(tag, false)
			return ctx.Err()
		case err := <-lost:
			if err == nil {
				return errors.New("connection closed")
			}
			return fmt.Errorf("connection lost: %s", err.Reason)
		case delivery, open := <-deliveries:
			if !open {
				return errors.New("consumer cancelled")
			}
			handling.Go(func() { c.handle(ctx, delivery, out) })
		}
	}
}

func (c *Consumer) declareQueues(channel *amqp.Channel) error {
	declare := func(name string, args amqp.Table) error {
		if _, err := channel.QueueDeclare(name, true, false, false, false, args); err != nil {
			return fmt.Errorf("declare queue %s: %w", name, err)
		}
		return nil
	}

	if err := declare(c.settings.Queue, nil); err != nil {
		return err
	}
	// A retry queue has no consumer. Its TTL is a timer: when it expires,
	// RabbitMQ dead-letters the message back onto the main queue.
	delays := slices.Clone(c.settings.RetryDelays)
	slices.Sort(delays)
	for _, delay := range slices.Compact(delays) {
		err := declare(c.retryQueue(delay), amqp.Table{
			"x-message-ttl":             int32(delay.Milliseconds()),
			"x-dead-letter-exchange":    "",
			"x-dead-letter-routing-key": c.settings.Queue,
		})
		if err != nil {
			return err
		}
	}
	return declare(c.deadLetterQueue(), nil)
}

// handle stores one message, then acknowledges it. A failure goes to
// onFailure instead.
func (c *Consumer) handle(ctx context.Context, delivery amqp.Delivery, out publisher) {
	// A message that was taken is finished even during shutdown.
	ctx = context.WithoutCancel(ctx)

	messageID := delivery.MessageId
	message, err := envelope.Parse(delivery.Body)
	if message != nil {
		messageID = message.MessageID
	}
	if err == nil {
		err = c.ingester.Ingest(ctx, message)
	}
	if err != nil {
		c.onFailure(ctx, delivery, out, err, messageID)
		return
	}
	c.acknowledge(delivery)
}

func (c *Consumer) onFailure(ctx context.Context, delivery amqp.Delivery, out publisher, cause error, messageID string) {
	problem := classify(cause)
	attempts := attemptOf(delivery.Headers)
	next := c.policy.decide(attempts, problem.permanent)

	destination := c.deadLetterQueue()
	headers := headersFor(delivery.Headers, 0)
	if !next.dead {
		destination = c.retryQueue(next.delay)
		headers = headersFor(delivery.Headers, attempts+1)
	}

	copied := publishingFrom(delivery, headers)
	if err := publishConfirmed(ctx, out, destination, copied); err != nil {
		c.log.Warn("Envelope transfer failed, requeueing",
			"error", err, "messageId", messageID, "attempts", attempts, "reason", "publish-failure")
		_ = delivery.Nack(false, true)
		return
	}

	// Acknowledge only after the broker confirmed the copy, so a crash in
	// between duplicates the message instead of losing it.
	c.acknowledge(delivery)

	attrs := []any{"error", redact(cause), "messageId", messageID, "attempts", attempts, "reason", problem.reason}
	if next.dead {
		c.log.Error("Envelope dead-lettered", attrs...)
		return
	}
	c.log.Warn("Envelope retry scheduled", attrs...)
}

func (c *Consumer) acknowledge(delivery amqp.Delivery) {
	if err := delivery.Ack(false); err != nil {
		// The channel is gone; the broker will redeliver the message and
		// intake skips what it already stored.
		c.log.Warn("Envelope could not be acknowledged", "error", err)
	}
}

// publishConfirmed gives the broker time to confirm even during shutdown.
func publishConfirmed(ctx context.Context, out publisher, queue string, message amqp.Publishing) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	return out.publish(ctx, queue, message)
}

// attemptOf reads the attempt number from the message. The header is set by
// this service, so any other value starts the count again at 1.
func attemptOf(headers amqp.Table) int {
	switch value := headers[attemptHeader].(type) {
	case int:
		return positive(int64(value))
	case int8:
		return positive(int64(value))
	case int16:
		return positive(int64(value))
	case int32:
		return positive(int64(value))
	case int64:
		return positive(value)
	case uint8:
		return positive(int64(value))
	case uint16:
		return positive(int64(value))
	case uint32:
		return positive(int64(value))
	}
	return 1
}

func positive(value int64) int {
	if value < 1 || value > 1<<31 {
		return 1
	}
	return int(value)
}

// headersFor copies the headers, replacing the attempt number. An attempt of 0
// leaves it out, which gives a message in the dead-letter queue a fresh retry
// budget if someone republishes it.
func headersFor(headers amqp.Table, attempt int) amqp.Table {
	copied := amqp.Table{}
	for name, value := range headers {
		if name != attemptHeader {
			copied[name] = value
		}
	}
	if attempt > 0 {
		copied[attemptHeader] = int32(attempt)
	}
	return copied
}

// publishingFrom keeps the original bytes and properties, so the copy is the
// same message.
func publishingFrom(delivery amqp.Delivery, headers amqp.Table) amqp.Publishing {
	return amqp.Publishing{
		Headers:         headers,
		ContentType:     delivery.ContentType,
		ContentEncoding: delivery.ContentEncoding,
		DeliveryMode:    amqp.Persistent,
		Priority:        delivery.Priority,
		CorrelationId:   delivery.CorrelationId,
		ReplyTo:         delivery.ReplyTo,
		MessageId:       delivery.MessageId,
		Timestamp:       delivery.Timestamp,
		Type:            delivery.Type,
		AppId:           delivery.AppId,
		Body:            delivery.Body,
	}
}

type channelPublisher struct {
	channel *amqp.Channel
}

func (p *channelPublisher) publish(ctx context.Context, queue string, message amqp.Publishing) error {
	confirmation, err := p.channel.PublishWithDeferredConfirmWithContext(ctx, "", queue, false, false, message)
	if err != nil {
		return err
	}
	acked, err := confirmation.WaitContext(ctx)
	if err != nil {
		return err
	}
	if !acked {
		return errors.New("broker refused the publish")
	}
	return nil
}
