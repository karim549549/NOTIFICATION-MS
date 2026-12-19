package envelope_test

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"

	"github.com/karim549549/notification-ms/go/internal/contracts"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

const valid = `{
  "messageId": "6f1f6f0e-5a49-4a43-9f3a-0f5f0a1f2b3c",
  "key": "order_confirmed",
  "occurredAt": "2026-12-13T10:00:00Z",
  "settings": {"priority": 500, "sandbox": false},
  "audiences": {
    "customer": {
      "data": {"orderNumber": "A-100", "total": "10.00", "link": "https://example.test/o"},
      "recipients": {
        "email": [{"to": "Customer@Example.test", "locale": "en", "cc": ["boss@example.test"]}],
        "push": [{"to": "device-1", "locale": "ar", "sendAt": "2026-12-14T10:00:00+02:00"}]
      }
    }
  }
}`

func TestSchemaCopyMatchesSpec(t *testing.T) {
	spec, err := os.ReadFile("../../../spec/envelope.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	copied, err := os.ReadFile("envelope.schema.json")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(spec, copied) {
		t.Fatal("internal/envelope/envelope.schema.json differs from spec/envelope.schema.json; copy the spec file over it")
	}
}

func TestParseValid(t *testing.T) {
	got, err := envelope.Parse([]byte(valid))
	if err != nil {
		t.Fatal(err)
	}
	customer := got.Audiences[contracts.Customer]
	if got.Key != "order_confirmed" || customer == nil {
		t.Fatalf("unexpected envelope: %+v", got)
	}
	if recipients := customer.Recipients[contracts.Email]; len(recipients) != 1 || recipients[0].CC[0] != "boss@example.test" {
		t.Errorf("email recipients = %+v", recipients)
	}
	if push := customer.Recipients[contracts.Push]; push[0].SendAt == nil {
		t.Error("push sendAt was not parsed")
	}
	if got.Audiences[contracts.Merchant] != nil {
		t.Error("merchant should be absent")
	}
}

func TestParseRejects(t *testing.T) {
	tests := []struct {
		name string
		body string
		want error
	}{
		{"not json", `{ "secret@example.test":`, envelope.ErrMalformed},
		{"empty object", `{}`, envelope.ErrSchema},
		{"bad uuid", strings.Replace(valid, "6f1f6f0e-5a49-4a43-9f3a-0f5f0a1f2b3c", "nope", 1), envelope.ErrSchema},
		{"bad email", strings.Replace(valid, "Customer@Example.test", "not-an-email", 1), envelope.ErrSchema},
		{"bad channel", strings.Replace(valid, `"push": [`, `"pager": [`, 1), envelope.ErrSchema},
		{"priority too high", strings.Replace(valid, `"priority": 500`, `"priority": 1001`, 1), envelope.ErrSchema},
		{"bad sendAt", strings.Replace(valid, "2026-12-14T10:00:00+02:00", "tomorrow", 1), envelope.ErrSchema},
		{"unknown key", strings.Replace(valid, `"order_confirmed"`, `"secret@example.test"`, 1), envelope.ErrInvalid},
		{"audience not declared", strings.Replace(valid, `"customer": {`, `"admin": {`, 1), envelope.ErrInvalid},
		{"channel not declared", strings.Replace(valid, `"push": [`, `"sms": [`, 1), envelope.ErrInvalid},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := envelope.Parse([]byte(test.body))
			if !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
			if test.want != envelope.ErrInvalid && strings.Contains(err.Error(), "secret@example.test") {
				t.Errorf("error leaks producer data: %v", err)
			}
		})
	}
}

func TestAttachmentLimit(t *testing.T) {
	attach := func(size int) string {
		content := base64.StdEncoding.EncodeToString(make([]byte, size))
		return strings.Replace(valid, `"recipients"`,
			fmt.Sprintf(`"attachments": [{"content": %q, "filename": "a.bin"}], "recipients"`, content), 1)
	}

	if _, err := envelope.Parse([]byte(attach(contracts.AttachmentsMaxTotalBytes))); err != nil {
		t.Fatalf("a file of exactly the limit was rejected: %v", err)
	}
	_, err := envelope.Parse([]byte(attach(contracts.AttachmentsMaxTotalBytes + 1)))
	if !errors.Is(err, envelope.ErrInvalid) {
		t.Fatalf("error = %v, want ErrInvalid", err)
	}
}
