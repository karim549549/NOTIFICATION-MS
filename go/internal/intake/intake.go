// Package intake stores a validated envelope: one request per audience and
// the batches for each of its channels, all in one transaction.
package intake

import (
	"context"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/delivery"
	"github.com/karim549549/notification-ms/go/internal/envelope"
	"github.com/karim549549/notification-ms/go/internal/notifications"
)

type Service struct {
	pool     *pgxpool.Pool
	delivery *delivery.Service
	log      *slog.Logger
}

func NewService(pool *pgxpool.Pool, deliveries *delivery.Service, log *slog.Logger) *Service {
	return &Service{pool: pool, delivery: deliveries, log: log}
}

// Ingest stores everything one message asks for, or nothing.
//
// There is never a state where the email was queued but the SMS was
// forgotten. A message that was already stored is skipped without error, so
// a redelivery is harmless.
func (s *Service) Ingest(ctx context.Context, message *envelope.Envelope) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		for _, audience := range contracts.Audiences {
			if err := s.storeAudience(ctx, tx, message, audience); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Service) storeAudience(ctx context.Context, tx pgx.Tx, message *envelope.Envelope, audience contracts.Audience) error {
	content := message.Audiences[audience]
	if content == nil {
		return nil
	}

	type channelTargets struct {
		channel contracts.Channel
		targets []delivery.Target
	}
	var deliveries []channelTargets
	for _, channel := range contracts.Channels {
		if targets := toTargets(channel, content.Recipients[channel]); len(targets) > 0 {
			deliveries = append(deliveries, channelTargets{channel, targets})
		}
	}
	if len(deliveries) == 0 {
		return nil
	}

	requestID, inserted, err := notifications.InsertIfAbsent(ctx, tx, notifications.NewRequest{
		MessageID:   message.MessageID,
		Audience:    audience,
		Key:         message.Key,
		Data:        content.Data,
		Attachments: content.Attachments,
		Priority:    message.Settings.Priority,
		OccurredAt:  message.OccurredAt,
	})
	if err != nil {
		return err
	}
	if !inserted {
		s.log.InfoContext(ctx, "Skipped stored message", "messageId", message.MessageID, "audience", audience)
		return nil
	}

	for _, entry := range deliveries {
		err := s.delivery.Enqueue(ctx, tx, delivery.EnqueueRequest{
			RequestID: requestID,
			Channel:   entry.channel,
			Targets:   entry.targets,
			Priority:  message.Settings.Priority,
			SendAt:    content.SendAt,
			Sandbox:   message.Settings.Sandbox,
		})
		if err != nil {
			return err
		}
	}
	return nil
}

// toTargets sends once per address within a channel. Email addresses are
// compared in lower case. When an address repeats, the last entry wins but
// the address keeps its first position.
func toTargets(channel contracts.Channel, recipients []envelope.Recipient) []delivery.Target {
	var targets []delivery.Target
	position := map[string]int{}

	for _, recipient := range recipients {
		address := strings.TrimSpace(recipient.To)
		if channel == contracts.Email {
			address = strings.ToLower(address)
		}
		target := delivery.Target{
			Recipient: delivery.Recipient{
				Address:         address,
				CC:              toAddresses(recipient.CC),
				BCC:             toAddresses(recipient.BCC),
				Personalization: recipient.Data,
			},
			Locale: recipient.Locale,
			SendAt: recipient.SendAt,
		}
		if index, seen := position[address]; seen {
			targets[index] = target
			continue
		}
		position[address] = len(targets)
		targets = append(targets, target)
	}
	return targets
}

func toAddresses(list []string) []delivery.Address {
	if len(list) == 0 {
		return nil
	}
	addresses := make([]delivery.Address, len(list))
	for i, address := range list {
		addresses[i] = delivery.Address{Address: address}
	}
	return addresses
}
