package mail

import (
	"fmt"

	"github.com/karim549549/notification-ms/go/internal/contracts"
)

// email is what one notification looks like as an email: a template and a
// subject built from the data. A notification without an email is caught
// before it runs.
type email struct {
	template string
	subject  func(locale string, data map[string]any) (string, error)
}

var emails = map[string]email{
	contracts.OrderConfirmed.Key: {
		template: "order-confirmed",
		subject: func(locale string, data map[string]any) (string, error) {
			number, err := field(data, "orderNumber")
			if err != nil {
				return "", err
			}
			if locale == contracts.LocaleArabic {
				return "تم تأكيد الطلب " + number, nil
			}
			return "Order " + number + " confirmed", nil
		},
	},
	contracts.PaymentFailed.Key: {
		template: "payment-failed",
		subject: func(locale string, data map[string]any) (string, error) {
			number, err := field(data, "orderNumber")
			if err != nil {
				return "", err
			}
			if locale == contracts.LocaleArabic {
				return "فشل الدفع للطلب " + number, nil
			}
			return "Payment failed for order " + number, nil
		},
	},
	contracts.PasswordReset.Key: {
		template: "password-reset",
		subject: func(locale string, _ map[string]any) (string, error) {
			if locale == contracts.LocaleArabic {
				return "إعادة تعيين كلمة المرور", nil
			}
			return "Reset your password", nil
		},
	},
}

func field(data map[string]any, name string) (string, error) {
	value, ok := data[name]
	if !ok || value == nil {
		return "", fmt.Errorf("data is missing %q", name)
	}
	return fmt.Sprint(value), nil
}
