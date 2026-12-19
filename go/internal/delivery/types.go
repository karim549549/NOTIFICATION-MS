// Package delivery turns stored requests into batches, hands them out to
// dispatchers and records what happened to them.
package delivery

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

type Status string

const (
	Pending   Status = "pending"
	Sending   Status = "sending"
	Sent      Status = "sent"
	Dead      Status = "dead"
	Sandboxed Status = "sandboxed"
)

type Address struct {
	Address string `json:"address"`
}

// Recipient is stored inside a batch. The field names match what the
// TypeScript implementation writes.
type Recipient struct {
	Address         string          `json:"address"`
	CC              []Address       `json:"cc,omitempty"`
	BCC             []Address       `json:"bcc,omitempty"`
	Personalization json.RawMessage `json:"personalization,omitempty"`
}

// Target is a recipient before it is placed in a batch.
type Target struct {
	Recipient
	Locale string
	SendAt *time.Time
}

type NewBatch struct {
	RequestID     string
	Channel       contracts.Channel
	Locale        string
	Priority      int
	NextAttemptAt *time.Time
	Sandbox       bool
	Recipients    []Recipient
}

type EnqueueRequest struct {
	RequestID string
	Channel   contracts.Channel
	Targets   []Target
	Priority  int
	SendAt    *time.Time
	Sandbox   bool
}

// ClaimedBatch is a batch this process now holds a lease on.
type ClaimedBatch struct {
	ID          string
	RequestID   string
	Channel     contracts.Channel
	Locale      string
	Priority    int
	Recipients  []Recipient
	Attempts    int
	Key         string
	Audience    contracts.Audience
	Data        json.RawMessage
	Attachments []envelope.Attachment
}

type FailureChange struct {
	Status        Status
	NextAttemptAt time.Time
	LastError     string
}

// Message is what a channel adapter is asked to send.
type Message struct {
	BatchID     string
	Key         string
	Audience    contracts.Audience
	Locale      string
	Data        json.RawMessage
	Attachments []envelope.Attachment
	Recipients  []Recipient
}

type SendResult struct {
	ProviderMessageID string
}

// Transport is the one interface every channel implements. Queueing, retries
// and scheduling are the same for all channels; only the last step differs.
type Transport interface {
	// MaxRecipientsPerBatch is how many addresses one Send call may carry.
	MaxRecipientsPerBatch() int
	// Send returns a *PermanentError when retrying cannot help. Any other
	// error is treated as temporary.
	Send(ctx context.Context, message Message) (SendResult, error)
}

// PermanentError tells the dispatcher not to retry.
type PermanentError struct {
	Reason string
}

func (e *PermanentError) Error() string { return e.Reason }

func IsPermanent(err error) bool {
	var permanent *PermanentError
	return errors.As(err, &permanent)
}
