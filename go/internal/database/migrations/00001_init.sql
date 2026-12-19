-- +goose Up
CREATE TABLE notification_request (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id uuid NOT NULL,
    audience varchar(20) NOT NULL,
    key varchar(150) NOT NULL,
    data jsonb NOT NULL,
    attachments jsonb,
    priority integer NOT NULL,
    occurred_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_notification_request_message_audience UNIQUE (message_id, audience),
    CONSTRAINT ck_notification_request_audience CHECK (audience IN ('customer', 'merchant', 'admin'))
);

CREATE TABLE outbound_batch (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id uuid NOT NULL REFERENCES notification_request (id) ON DELETE RESTRICT,
    channel varchar(20) NOT NULL,
    locale varchar(2) NOT NULL,
    priority integer NOT NULL,
    recipients jsonb NOT NULL,
    status varchar(20) NOT NULL DEFAULT 'pending',
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamptz NOT NULL DEFAULT now(),
    locked_until timestamptz,
    last_error text,
    provider_message_id varchar(255),
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_outbound_batch_locale CHECK (locale IN ('en', 'ar')),
    CONSTRAINT ck_outbound_batch_channel CHECK (channel IN ('email', 'sms', 'whatsapp', 'push')),
    CONSTRAINT ck_outbound_batch_status CHECK (status IN ('pending', 'sending', 'sent', 'dead', 'sandboxed'))
);

-- Partial indexes keep the claim query small: only due work is indexed.
CREATE INDEX idx_outbound_batch_due
    ON outbound_batch (priority DESC NULLS LAST, next_attempt_at)
    WHERE status = 'pending';

CREATE INDEX idx_outbound_batch_lease
    ON outbound_batch (locked_until)
    WHERE status = 'sending';

CREATE INDEX idx_outbound_batch_request ON outbound_batch (request_id);

-- +goose Down
DROP TABLE outbound_batch;
DROP TABLE notification_request;
