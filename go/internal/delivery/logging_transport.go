package delivery

import (
	"context"
	"log/slog"

	"github.com/google/uuid"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

// LoggingTransport stands in for a provider that is not connected yet. It logs
// the batch, without any address or content, and sends nothing.
type LoggingTransport struct {
	channel contracts.Channel
	max     int
	log     *slog.Logger
}

func NewLoggingTransport(log *slog.Logger, channel contracts.Channel, maxRecipientsPerBatch int) *LoggingTransport {
	return &LoggingTransport{channel: channel, max: maxRecipientsPerBatch, log: log}
}

func (t *LoggingTransport) MaxRecipientsPerBatch() int { return t.max }

func (t *LoggingTransport) Send(_ context.Context, message Message) (SendResult, error) {
	t.log.Info("No provider configured, batch logged only",
		"channel", t.channel,
		"batchId", message.BatchID,
		"notificationKey", message.Key,
		"recipients", len(message.Recipients))
	return SendResult{ProviderMessageID: "log_" + uuid.NewString()}, nil
}
