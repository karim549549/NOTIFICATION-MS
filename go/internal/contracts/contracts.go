// Package contracts declares which notifications exist and who may receive
// them. Producers and this service must agree on these definitions; the same
// list is kept in spec/notifications.json.
package contracts

import "slices"

type Audience string

const (
	Customer Audience = "customer"
	Merchant Audience = "merchant"
	Admin    Audience = "admin"
)

// Audiences lists every audience in the order they are stored.
var Audiences = []Audience{Customer, Merchant, Admin}

type Channel string

const (
	Email    Channel = "email"
	SMS      Channel = "sms"
	WhatsApp Channel = "whatsapp"
	Push     Channel = "push"
)

// Channels lists every channel in the order batches are created.
var Channels = []Channel{Email, SMS, WhatsApp, Push}

const (
	LocaleEnglish = "en"
	LocaleArabic  = "ar"
)

const (
	PriorityMin = 0
	PriorityMax = 1000
)

// AttachmentsMaxTotalBytes caps the decoded attachments of one audience.
const AttachmentsMaxTotalBytes = 20 * 1024 * 1024

type Definition struct {
	Key       string
	Priority  int
	Audiences map[Audience][]Channel
}

// Allows reports whether the notification may be sent to the audience over
// the channel.
func (d Definition) Allows(audience Audience, channel Channel) bool {
	return slices.Contains(d.Audiences[audience], channel)
}

var (
	OrderConfirmed = Definition{
		Key:      "order_confirmed",
		Priority: 500,
		Audiences: map[Audience][]Channel{
			Customer: {Email, Push},
			Merchant: {Email},
		},
	}
	PaymentFailed = Definition{
		Key:      "payment_failed",
		Priority: 800,
		Audiences: map[Audience][]Channel{
			Customer: {Email, SMS, Push},
			Admin:    {Email},
		},
	}
	PasswordReset = Definition{
		Key:      "password_reset",
		Priority: 900,
		Audiences: map[Audience][]Channel{
			Customer: {Email, SMS, WhatsApp},
		},
	}
)

// All is every notification this service knows how to handle.
var All = []Definition{OrderConfirmed, PaymentFailed, PasswordReset}

func ByKey(key string) (Definition, bool) {
	for _, definition := range All {
		if definition.Key == key {
			return definition, true
		}
	}
	return Definition{}, false
}
