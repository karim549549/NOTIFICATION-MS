// Package notifications stores what each message asked for, once per audience.
package notifications

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

type NewRequest struct {
	MessageID   string
	Audience    contracts.Audience
	Key         string
	Data        json.RawMessage
	Attachments []envelope.Attachment
	Priority    int
	OccurredAt  time.Time
}

// InsertIfAbsent stores the request and returns its id. It returns false when
// this message was already stored for the audience.
//
// The database enforces uniqueness, so two instances handling the same message
// at the same moment cannot both insert it, which a "check, then insert"
// would allow.
func InsertIfAbsent(ctx context.Context, tx pgx.Tx, request NewRequest) (id string, inserted bool, err error) {
	var attachments any
	if request.Attachments != nil {
		attachments = request.Attachments
	}
	data := request.Data
	if len(data) == 0 {
		data = json.RawMessage(`{}`)
	}

	err = tx.QueryRow(ctx, `
		INSERT INTO notification_request
			(message_id, audience, key, data, attachments, priority, occurred_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT DO NOTHING
		RETURNING id::text`,
		request.MessageID, request.Audience, request.Key, data, attachments, request.Priority, request.OccurredAt,
	).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, fmt.Errorf("insert notification request: %w", err)
	}
	return id, true, nil
}
