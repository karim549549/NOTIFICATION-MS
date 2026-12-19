// Package envelope decodes and validates the one message producers publish.
package envelope

import (
	"bytes"
	_ "embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/santhosh-tekuri/jsonschema/v6"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

// schemaJSON is a copy of spec/envelope.schema.json. A test keeps it equal to
// the original, because go:embed cannot reach outside this module.
//
//go:embed envelope.schema.json
var schemaJSON []byte

var schema = mustCompileSchema()

type Envelope struct {
	MessageID  string                                  `json:"messageId"`
	Key        string                                  `json:"key"`
	OccurredAt time.Time                               `json:"occurredAt"`
	Settings   Settings                                `json:"settings"`
	Audiences  map[contracts.Audience]*AudienceMessage `json:"audiences"`
}

type Settings struct {
	Priority int  `json:"priority"`
	Sandbox  bool `json:"sandbox"`
}

type AudienceMessage struct {
	Data        json.RawMessage                   `json:"data"`
	Recipients  map[contracts.Channel][]Recipient `json:"recipients"`
	Attachments []Attachment                      `json:"attachments"`
	SendAt      *time.Time                        `json:"sendAt"`
}

type Recipient struct {
	To     string          `json:"to"`
	Locale string          `json:"locale"`
	CC     []string        `json:"cc"`
	BCC    []string        `json:"bcc"`
	Data   json.RawMessage `json:"data"`
	SendAt *time.Time      `json:"sendAt"`
}

type Attachment struct {
	Content  string `json:"content"`
	Filename string `json:"filename"`
	Type     string `json:"type,omitempty"`
}

// Errors returned by Parse. All of them are permanent: reading the same
// message again will never succeed.
var (
	// ErrMalformed means the body is not JSON.
	ErrMalformed = errors.New("envelope is not valid JSON")
	// ErrSchema means the body does not match envelope.schema.json. The
	// schema's own messages quote the producer's values, so they are dropped.
	ErrSchema = errors.New("envelope does not match the schema")
	// ErrInvalid means the envelope is well formed but breaks a rule that the
	// schema cannot express, such as an unknown key.
	ErrInvalid = errors.New("envelope is invalid")
)

// Parse decodes a message body and checks it against the schema and the
// notification definitions. When only the notification rules are broken
// (ErrInvalid), it returns the envelope together with the error.
func Parse(body []byte) (*Envelope, error) {
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
	if err != nil {
		return nil, ErrMalformed
	}
	if err := schema.Validate(document); err != nil {
		return nil, ErrSchema
	}

	var envelope Envelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return nil, ErrSchema
	}
	if err := envelope.Validate(); err != nil {
		// The envelope is returned too, so the caller can log its messageId.
		return &envelope, err
	}
	return &envelope, nil
}

// Validate applies the rules the schema cannot express.
func (e *Envelope) Validate() error {
	definition, ok := contracts.ByKey(e.Key)
	if !ok {
		return invalid("unknown key %q", e.Key)
	}
	if e.Settings.Priority < contracts.PriorityMin || e.Settings.Priority > contracts.PriorityMax {
		return invalid("priority out of range: %d", e.Settings.Priority)
	}

	for _, audience := range contracts.Audiences {
		message := e.Audiences[audience]
		if message == nil {
			continue
		}
		if _, declared := definition.Audiences[audience]; !declared {
			return invalid("audience %s is not declared by %s", audience, e.Key)
		}
		for channel := range message.Recipients {
			if !definition.Allows(audience, channel) {
				return invalid("audience %s of %s does not use %s", audience, e.Key, channel)
			}
		}
		if size := attachmentBytes(message.Attachments); size > contracts.AttachmentsMaxTotalBytes {
			return invalid("audience %s of %s: attachments exceed %d bytes", audience, e.Key, contracts.AttachmentsMaxTotalBytes)
		}
	}
	return nil
}

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

// attachmentBytes is the size of the files once their base64 is decoded.
func attachmentBytes(attachments []Attachment) int {
	total := 0
	for _, attachment := range attachments {
		content := attachment.Content
		padding := len(content) - len(strings.TrimRight(content, "="))
		total += base64.StdEncoding.DecodedLen(len(content)) - min(padding, 2)
	}
	return total
}

func mustCompileSchema() *jsonschema.Schema {
	document, err := jsonschema.UnmarshalJSON(bytes.NewReader(schemaJSON))
	if err != nil {
		panic(fmt.Sprintf("envelope schema is not JSON: %v", err))
	}
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	const location = "envelope.schema.json"
	if err := compiler.AddResource(location, document); err != nil {
		panic(fmt.Sprintf("envelope schema cannot be added: %v", err))
	}
	compiled, err := compiler.Compile(location)
	if err != nil {
		panic(fmt.Sprintf("envelope schema cannot be compiled: %v", err))
	}
	return compiled
}
