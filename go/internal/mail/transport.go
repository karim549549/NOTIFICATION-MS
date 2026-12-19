package mail

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"time"

	gomail "github.com/wneessen/go-mail"

	"github.com/karim549549/notification-ms/go/internal/delivery"
)

// Provider timeouts must stay well under the dispatcher's lease, otherwise a
// slow send can outlive its lease and be sent twice.
const smtpTimeout = 15 * time.Second

// Transport sends one email per batch.
//
// Each email is personalized and sent on its own, so a retry never resends
// the ones that already went out.
type Transport struct {
	from     string
	client   *gomail.Client
	renderer *Renderer
}

func NewTransport(from, smtpURL string, renderer *Renderer) (*Transport, error) {
	client, err := newClient(smtpURL)
	if err != nil {
		return nil, err
	}
	return &Transport{from: from, client: client, renderer: renderer}, nil
}

func newClient(smtpURL string) (*gomail.Client, error) {
	parsed, err := url.Parse(smtpURL)
	if err != nil || parsed.Hostname() == "" {
		return nil, errors.New("SMTP_URL must look like smtp://host:port")
	}
	options := []gomail.Option{gomail.WithTimeout(smtpTimeout)}

	port := 25
	switch parsed.Scheme {
	case "smtp":
		options = append(options, gomail.WithTLSPolicy(gomail.TLSOpportunistic))
	case "smtps":
		port = 465
		options = append(options, gomail.WithSSL())
	default:
		return nil, errors.New("SMTP_URL must start with smtp:// or smtps://")
	}
	if text := parsed.Port(); text != "" {
		if port, err = strconv.Atoi(text); err != nil {
			return nil, errors.New("SMTP_URL has an invalid port")
		}
	}
	options = append(options, gomail.WithPort(port))

	if parsed.User != nil {
		password, _ := parsed.User.Password()
		options = append(options,
			gomail.WithSMTPAuth(gomail.SMTPAuthAutoDiscover),
			gomail.WithUsername(parsed.User.Username()),
			gomail.WithPassword(password))
	}
	return gomail.NewClient(parsed.Hostname(), options...)
}

func (t *Transport) MaxRecipientsPerBatch() int { return 1 }

func (t *Transport) Send(ctx context.Context, batch delivery.Message) (delivery.SendResult, error) {
	recipient := batch.Recipients[0]

	data, err := mergeData(batch.Data, recipient.Personalization)
	if err != nil {
		return delivery.SendResult{}, &delivery.PermanentError{Reason: "Mail data is not an object"}
	}
	definition, ok := emails[batch.Key]
	if !ok {
		return delivery.SendResult{}, &delivery.PermanentError{Reason: "No email is defined for " + batch.Key}
	}
	subject, err := definition.subject(batch.Locale, data)
	if err != nil {
		return delivery.SendResult{}, &delivery.PermanentError{Reason: err.Error()}
	}
	body, err := t.renderer.Render(definition.template, batch.Locale, data)
	if err != nil {
		return delivery.SendResult{}, &delivery.PermanentError{Reason: err.Error()}
	}

	message := gomail.NewMsg()
	if err := t.compose(message, recipient, subject, body); err != nil {
		return delivery.SendResult{}, &delivery.PermanentError{Reason: "Mail could not be composed"}
	}
	for _, attachment := range batch.Attachments {
		content, err := base64.StdEncoding.DecodeString(attachment.Content)
		if err != nil {
			return delivery.SendResult{}, &delivery.PermanentError{Reason: "Attachment is not valid base64"}
		}
		options := []gomail.FileOption{}
		if attachment.Type != "" {
			options = append(options, gomail.WithFileContentType(gomail.ContentType(attachment.Type)))
		}
		if err := message.AttachReader(attachment.Filename, bytes.NewReader(content), options...); err != nil {
			return delivery.SendResult{}, &delivery.PermanentError{Reason: "Attachment could not be added"}
		}
	}

	if err := t.client.DialAndSendWithContext(ctx, message); err != nil {
		return delivery.SendResult{}, toDeliveryError(err)
	}
	return delivery.SendResult{ProviderMessageID: message.GetMessageID()}, nil
}

func (t *Transport) compose(message *gomail.Msg, recipient delivery.Recipient, subject, body string) error {
	if err := message.From(t.from); err != nil {
		return err
	}
	if err := message.To(recipient.Address); err != nil {
		return err
	}
	if err := message.Cc(addresses(recipient.CC)...); err != nil {
		return err
	}
	if err := message.Bcc(addresses(recipient.BCC)...); err != nil {
		return err
	}
	message.Subject(subject)
	message.SetBodyString(gomail.TypeTextHTML, body)
	message.SetMessageID()
	return nil
}

func addresses(list []delivery.Address) []string {
	result := make([]string, len(list))
	for i, address := range list {
		result[i] = address.Address
	}
	return result
}

// mergeData lets a recipient's own values win over the notification's.
func mergeData(shared, personal json.RawMessage) (map[string]any, error) {
	merged := map[string]any{}
	for _, raw := range []json.RawMessage{shared, personal} {
		if len(raw) == 0 {
			continue
		}
		var values map[string]any
		if err := json.Unmarshal(raw, &values); err != nil {
			return nil, err
		}
		for name, value := range values {
			merged[name] = value
		}
	}
	return merged, nil
}

// toDeliveryError tells the dispatcher whether another try could help. The
// provider's own message is not kept, because it can quote the address.
func toDeliveryError(err error) error {
	var sendError *gomail.SendError
	if errors.As(err, &sendError) {
		reason := fmt.Sprintf("Mail could not be sent (%s)", sendError.Reason)
		if !sendError.IsTemp() {
			return &delivery.PermanentError{Reason: reason}
		}
		return errors.New(reason)
	}
	return errors.New("Mail could not be sent (provider unreachable)")
}
