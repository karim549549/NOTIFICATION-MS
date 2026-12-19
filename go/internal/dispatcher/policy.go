package dispatcher

import (
	"time"

	"github.com/karim549549/notification-ms/go/internal/config"
)

// Decision is what to do with a batch whose send failed.
type Decision struct {
	Dead          bool
	NextAttemptAt time.Time
}

// Decide gives up on a permanent failure or when the attempts are used up.
// Otherwise it retries after a delay that doubles each time, up to a cap.
func Decide(settings config.Dispatcher, attempts int, permanent bool, now time.Time) Decision {
	if permanent || attempts >= settings.RetryMaxAttempts {
		return Decision{Dead: true}
	}
	delay := settings.RetryBaseDelay
	for i := 1; i < attempts && delay < settings.RetryMaxDelay; i++ {
		delay *= 2
	}
	return Decision{NextAttemptAt: now.Add(min(delay, settings.RetryMaxDelay))}
}
