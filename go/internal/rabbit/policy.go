package rabbit

import (
	"errors"
	"time"

	"github.com/karim549549/notification-ms/go/internal/database"
	"github.com/karim549549/notification-ms/go/internal/envelope"
)

// failure says what kind of problem intake hit.
type failure struct {
	permanent bool
	reason    string
}

// classify decides whether trying again could help. Bad JSON stays bad however
// often it is read, and Postgres error classes 22 (invalid data) and 23
// (constraint violation) are the same: the data is wrong, not the moment.
// Everything else, such as a lost connection, deserves another try.
func classify(err error) failure {
	switch {
	case errors.Is(err, envelope.ErrSchema):
		return failure{permanent: true, reason: "schema-validation"}
	case errors.Is(err, envelope.ErrMalformed),
		errors.Is(err, envelope.ErrInvalid),
		database.IsPermanent(err):
		return failure{permanent: true, reason: "permanent-failure"}
	}
	return failure{reason: "intake-failure"}
}

// redact removes anything from an error that could contain producer data
// before it is logged or sent to Sentry.
func redact(err error) error {
	if errors.Is(err, envelope.ErrInvalid) {
		return envelope.ErrInvalid
	}
	return database.Sanitize(err)
}

// decision is where a failed message goes next.
type decision struct {
	dead  bool
	delay time.Duration
}

// retryPolicy picks the retry queue for an attempt, or the dead-letter queue
// when the attempts are used up or the failure is permanent.
type retryPolicy struct {
	delays []time.Duration
}

func (p retryPolicy) decide(attempt int, permanent bool) decision {
	if permanent || attempt > len(p.delays) {
		return decision{dead: true}
	}
	return decision{delay: p.delays[attempt-1]}
}
