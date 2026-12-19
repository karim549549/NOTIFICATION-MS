package delivery

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

type Service struct {
	repository *Repository
	transports map[contracts.Channel]Transport
}

// NewService needs a transport for every channel.
func NewService(repository *Repository, transports map[contracts.Channel]Transport) (*Service, error) {
	for _, channel := range contracts.Channels {
		if transports[channel] == nil {
			return nil, fmt.Errorf("no transport for channel %s", channel)
		}
	}
	return &Service{repository: repository, transports: transports}, nil
}

// Enqueue splits the targets into batches and stores them in the caller's
// transaction.
//
// Targets share a batch only when they share a locale and a send time, and a
// batch never carries more addresses than the channel's transport accepts.
func (s *Service) Enqueue(ctx context.Context, tx pgx.Tx, request EnqueueRequest) error {
	limit := s.transports[request.Channel].MaxRecipientsPerBatch()

	var batches []NewBatch
	for _, group := range groupTargets(request.Targets, request.SendAt) {
		nextAttemptAt := group[0].SendAt
		if nextAttemptAt == nil {
			nextAttemptAt = request.SendAt
		}
		for _, chunk := range cutByAddresses(group, limit) {
			recipients := make([]Recipient, len(chunk))
			for i, target := range chunk {
				recipients[i] = target.Recipient
			}
			batches = append(batches, NewBatch{
				RequestID:     request.RequestID,
				Channel:       request.Channel,
				Locale:        group[0].Locale,
				Priority:      request.Priority,
				NextAttemptAt: nextAttemptAt,
				Sandbox:       request.Sandbox,
				Recipients:    recipients,
			})
		}
	}
	return s.repository.Insert(ctx, tx, batches)
}

func (s *Service) Dequeue(ctx context.Context, limit int, lease time.Duration) ([]ClaimedBatch, error) {
	channels := make([]string, len(contracts.Channels))
	for i, channel := range contracts.Channels {
		channels[i] = string(channel)
	}
	return s.repository.Claim(ctx, channels, limit, lease)
}

func (s *Service) Send(ctx context.Context, batch ClaimedBatch) (SendResult, error) {
	return s.transports[batch.Channel].Send(ctx, Message{
		BatchID:     batch.ID,
		Key:         batch.Key,
		Audience:    batch.Audience,
		Locale:      batch.Locale,
		Data:        batch.Data,
		Attachments: batch.Attachments,
		Recipients:  batch.Recipients,
	})
}

func (s *Service) MarkSent(ctx context.Context, id, providerMessageID string, sentAt time.Time) (bool, error) {
	return s.repository.MarkSent(ctx, id, providerMessageID, sentAt)
}

func (s *Service) RecordFailure(ctx context.Context, id string, change FailureChange) (bool, error) {
	return s.repository.RecordFailure(ctx, id, change)
}

// cutByAddresses splits recipients so that no chunk carries more than limit
// addresses. Copies count as addresses, and a single recipient is never split.
func cutByAddresses(recipients []Target, limit int) [][]Target {
	var chunks [][]Target
	var current []Target
	addresses := 0

	for _, recipient := range recipients {
		weight := 1 + len(recipient.CC) + len(recipient.BCC)
		if len(current) > 0 && addresses+weight > limit {
			chunks = append(chunks, current)
			current, addresses = nil, 0
		}
		current = append(current, recipient)
		addresses += weight
	}
	if len(current) > 0 {
		chunks = append(chunks, current)
	}
	return chunks
}

// groupTargets keeps targets together only when they share a locale and a send
// time, in the order each group first appeared.
func groupTargets(targets []Target, requestSendAt *time.Time) [][]Target {
	var order []string
	groups := map[string][]Target{}
	for _, target := range targets {
		due := target.SendAt
		if due == nil {
			due = requestSendAt
		}
		key := target.Locale + "|"
		if due != nil {
			key += due.UTC().Format(time.RFC3339Nano)
		}
		if _, seen := groups[key]; !seen {
			order = append(order, key)
		}
		groups[key] = append(groups[key], target)
	}

	result := make([][]Target, len(order))
	for i, key := range order {
		result[i] = groups[key]
	}
	return result
}
