package mail

import (
	"strings"
	"testing"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

var sampleData = map[string]map[string]any{
	"order-confirmed": {"orderNumber": "A-100", "total": "10.00", "link": "https://example.test/orders"},
	"payment-failed":  {"orderNumber": "A-100", "reason": "Card declined", "retryLink": "https://example.test/pay"},
	"password-reset":  {"resetLink": "https://example.test/reset", "expiresInMinutes": 30},
}

func TestEveryTemplateRendersInEveryLocale(t *testing.T) {
	renderer, err := NewRenderer()
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range sampleData {
		for _, locale := range []string{contracts.LocaleEnglish, contracts.LocaleArabic} {
			html, err := renderer.Render(name, locale, data)
			if err != nil {
				t.Errorf("%s/%s: %v", name, locale, err)
				continue
			}
			wantDirection := `dir="ltr"`
			if locale == contracts.LocaleArabic {
				wantDirection = `dir="rtl"`
			}
			if !strings.Contains(html, wantDirection) || !strings.Contains(html, `lang="`+locale+`"`) {
				t.Errorf("%s/%s: layout is wrong: %s", name, locale, html)
			}
		}
	}
}

func TestValuesAreEscaped(t *testing.T) {
	renderer, _ := NewRenderer()
	html, err := renderer.Render("payment-failed", "en", map[string]any{
		"orderNumber": "<script>", "reason": "x", "retryLink": "y",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(html, "&lt;script&gt;") || strings.Contains(html, "<script>") {
		t.Fatalf("value was not escaped: %s", html)
	}
}

func TestMissingValueFailsInsteadOfMailingABlank(t *testing.T) {
	renderer, _ := NewRenderer()
	if _, err := renderer.Render("order-confirmed", "en", map[string]any{"orderNumber": "A-100"}); err == nil {
		t.Fatal("a missing value rendered as blank")
	}
}

func TestUnknownTemplate(t *testing.T) {
	renderer, _ := NewRenderer()
	if _, err := renderer.Render("nope", "en", nil); err == nil {
		t.Fatal("expected an error")
	}
}

func TestEveryNotificationHasAnEmail(t *testing.T) {
	for _, definition := range contracts.All {
		email, ok := emails[definition.Key]
		if !ok {
			t.Errorf("%s has no email", definition.Key)
			continue
		}
		subject, err := email.subject("en", sampleData[email.template])
		if err != nil || subject == "" {
			t.Errorf("%s subject = %q, %v", definition.Key, subject, err)
		}
	}
}
