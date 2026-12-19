# NOTIFICATION-MS

A notification microservice implemented in more than one language from a single design. Other services publish one event, and this service delivers it by email, SMS, WhatsApp or push.

It is built around one question: **what happens when something fails halfway?** A broker restarts, a provider times out, a process dies mid-send, or the same message arrives twice. Most of the decisions below answer it.

## Implementations

| Language | Folder | Status |
|---|---|---|
| TypeScript (NestJS) | [nestjs](nestjs) | Working |
| Go | [go](go) | Working |

Both follow the same [specification](spec) and run against the same RabbitMQ and PostgreSQL, each with its own database and queues. Black-box [conformance tests](conformance) are planned.

## Contents

- [Architecture](#architecture)
- [Features](#features)
- [Design decisions](#design-decisions)
- [Technology choices](#technology-choices)
- [Known limitations](#known-limitations)
- [Getting started](#getting-started)

## Architecture

```mermaid
flowchart LR
    P[Producer services] -->|one envelope per event| Q[(RabbitMQ)]
    Q --> I[Ingestion]
    Q -.retry / dead letter.-> Q
    I -->|one transaction| DB[(PostgreSQL)]
    DB --> D[Dispatcher loops]
    D --> E[Email]
    D --> S[SMS]
    D --> W[WhatsApp]
    D --> N[Push]
```

Intake and sending are separate on purpose. Intake only records what has to happen, so it stays fast and does not depend on any provider being up. Sending reads that record at its own pace.

## Features

- Event intake over RabbitMQ with delayed retries and a dead-letter queue
- Four channels behind interfaces: email, SMS, WhatsApp and push
- Typed, localized emails from HTML templates
- A Postgres-backed delivery queue with priorities, leases and exponential backoff
- Scheduled delivery and a sandbox mode that stores without sending
- Health checks and Sentry error reporting

The service has no business API. It takes work from the queue, and the only HTTP endpoints are `/health` and `/health/ready`.

## Design decisions

### One event in, not one call per channel

A producer says *what happened* and who should hear about it. This service decides how it is stored and delivered.

**Why:** producers stay unaware of providers, batching and retries. Changing any of those touches one service instead of every producer.

**Trade-off:** producers and this service must agree on the message shape.

### Notification definitions as a shared contract

Each notification is declared once. The samples are listed in [spec/notifications.json](spec/notifications.json), and each implementation declares them in its own language.

Three samples cover the options: `order_confirmed`, `payment_failed` and `password_reset`.

In a microservice system this code belongs in a **shared package** that producers and this service both install. Here each implementation keeps its own copy, to stay self-contained.

**Why:** a producer gets type checking and an envelope builder instead of hand-writing JSON, and both sides read the same definition. The service still validates every message, because a producer may be running an older version of the package.

**Why no template or entity ids:** a definition says what a notification is, not how a provider stores it. The producer sends the values to show, and this service never looks anything up.

### No shared database

Services share messages, never tables.

**Why:** each service can change its schema on its own, and one being slow or down does not take the others with it.

A producer still has its own problem: saving an order and publishing the event are two steps, and one can fail without the other. The usual answer is a **transactional outbox in the producer's own database**, for example with `@nestjs/outbox`:

```
order service                                   notification service
[own database: order + outbox row]
        relay --publish--> RabbitMQ --consume--> [own database]
```

A producer is not part of this repository. It must publish the envelope itself as the message body, so `@nestjs/outbox` would need a small custom transport, and `messageId` must be a UUID that stays the same when republished.

### When the broker itself is down

RabbitMQ protects against this service being down. It does not protect against **RabbitMQ being down**, or refusing messages because a hosted plan ran out of quota. If producers publish straight to it, every notification sent during the outage is lost, and nobody finds out until someone asks where an email went. A real outage of this kind has lasted days.

The fix is to never make the broker the only copy:

```mermaid
flowchart LR
    A[Producer service] -->|1. store envelope| O[(Producer database: envelope table)]
    A -->|2. publish| Q[(RabbitMQ)]
    Q --> N[Notification service]
    C[Nightly collector] -->|3. which of these arrived?| N
    C -->|republish what did not| Q
    C -->|delete what arrived| O
```

1. **Before publishing, the producer stores the envelope** in its own database, in a table shaped like this service's `notification_request` table. If the broker refuses the publish, the envelope is still there.
2. **A scheduled collector**, a control unit that runs for example every night, reads the producer's stored envelopes and asks this service which of them it has received, over HTTP or gRPC. Matching is by `messageId`.
3. For envelopes that arrived, the collector deletes the producer's copy. For the rest, it publishes them again. This is safe because intake already skips a `messageId` it has stored.

This is the same idea as the outbox above, with one difference: the outbox relay publishes continuously, while the collector is a slower safety net that catches what the first attempt and the broker's own retries missed.

**Trade-off:** an extra write and a table to clean up for every notification, and a lookup endpoint on this service.

**Not built yet:** the producer-side table, the collector, and the lookup endpoint here. Producers are outside this repository, so this describes what they should do.

### Attachments travel inside the envelope, for now

An envelope can carry files as base64, up to 20 MiB for one audience. This was chosen because attachments are rare, and it keeps the first version simple: one message holds everything.

It is not how most modern systems do it. Files make messages large, and a large message costs memory in the broker and in every retry copy. It also adds a size check that every consumer has to repeat.

The usual design is an **object store** such as S3:

1. The producer uploads the file and puts only its **key** in the envelope.
2. This service downloads the file when it sends the email, not at intake.

**Why:** messages stay small, and the producer's upload can be retried on its own. Access to the file can be limited to a short-lived link or a role.

**Trade-off:** a second system to run, and a new failure to handle: the file may be missing or the store may be down at send time. That is a temporary failure for the retry rules above, or a permanent one if the key does not exist.

**Not built yet.** The 20 MiB limit and the inline attachments stay until this is done.

### RabbitMQ for intake

**Why:** producers can publish while this service is down or slow, and nothing is lost. The work is a queue of tasks that each need an acknowledgement, a retry and a dead-letter path, which is what a broker like RabbitMQ is designed for. A log such as Kafka would add partitions and offsets for a replay ability this service does not need.

### The queues, and why there are several

With the default settings the service declares five queues:

| Queue | Consumed by | Purpose |
|---|---|---|
| `notification-envelope-queue` | this service | New messages |
| `….retry.30000` | nobody | Wait 30 seconds, then go back |
| `….retry.300000` | nobody | Wait 5 minutes, then go back |
| `….retry.1800000` | nobody | Wait 30 minutes, then go back |
| `…-dlq` | nobody | Parked for a person to inspect |

```mermaid
flowchart LR
    M[main queue] -->|temporary failure| R[retry queue]
    R -->|TTL expires| M
    M -->|permanent failure or retries used up| D[dead-letter queue]
```

Only **one** of them is a dead-letter queue in the usual sense. The retry queues use RabbitMQ's dead-lettering feature for a different job: as a timer.

Nothing consumes a retry queue, so a message sits there until its time to live runs out. RabbitMQ then "dead-letters" it, and the routing key points back at the main queue.

**Why not requeue immediately?** If the database is down, an immediate requeue fails again at once, thousands of times, and burns CPU and logs.

**Why one retry queue per delay?** RabbitMQ only expires messages from the head of a queue. In a shared queue, a 30 minute message at the front would hold back a 30 second message behind it.

**Why a separate dead-letter queue?** Without it, a message that can never succeed either loops for ever or is thrown away. Parking it keeps the evidence, and it can be republished once the cause is fixed.

### Deciding between retry and dead-letter

**Why:** bad JSON stays bad however often it is read. Postgres error classes 22 (invalid data) and 23 (constraint violation) are the same: the data is wrong, not the moment. Everything else, such as a lost connection, deserves another try.

The attempt number travels with the message in an `x-attempt` header, so any instance can continue where another stopped.

### Publish first, acknowledge second

**Why:** acknowledging removes the original. If that happened before the broker confirmed the copy, a crash in between would lose the message. The opposite order can at worst duplicate it, and duplicates are handled below.

### Idempotent intake

A unique key on `(message_id, audience)` means a redelivered message is skipped.

```sql
INSERT INTO notification_request (message_id, audience, ...)
VALUES ($1, $2, ...)
ON CONFLICT DO NOTHING
RETURNING id;
```

No row back means this message was already stored, so intake stops there.

**Why:** brokers deliver *at least once*. Making the database enforce uniqueness is safe even when two instances process the same message at the same moment, which a "check, then insert" would not be.

### Everything from one message in one transaction

The request and the batches for every channel are committed together.

**Why:** there is never a state where the email was queued but the SMS was forgotten. Writing to the database and then publishing to a second queue could fail between the two steps.

### PostgreSQL as the delivery queue

Email batches are rows, and dispatcher loops claim them in one statement:

```sql
UPDATE outbound_batch AS b
   SET status = 'sending',
       attempts = b.attempts + 1,
       locked_until = now() + make_interval(secs => $lease)
  FROM (
    SELECT id FROM outbound_batch
     WHERE channel = ANY($channels)
       AND ((status = 'pending' AND next_attempt_at <= now())
         OR (status = 'sending' AND locked_until < now()))
     ORDER BY priority DESC, next_attempt_at
     LIMIT $limit
       FOR UPDATE SKIP LOCKED
  ) AS due
 WHERE b.id = due.id
RETURNING b.id;
```

**Why a table and not a second queue?**

- The batches are created in the same transaction as the notification, so no second system has to be kept in step.
- `SKIP LOCKED` lets many loops and instances claim work without blocking each other or taking the same batch.
- Status, attempts and the last error can be inspected and requeued with plain SQL.
- Priority and scheduled sending are just columns in the query.

**Trade-off:** it relies on polling, and it would not match a dedicated broker at very high throughput. Partial indexes keep the query over due work small.

### Leases instead of locks

The row lock above lasts only for that statement. After it, the claim is the `locked_until` time.

**Why:** a network call can take a minute, and holding a transaction open that long ties up connections. If a process dies mid-send, its lease expires and another loop picks the batch up.

**Trade-off:** a send that outlives its lease can happen twice. Provider timeouts must stay well under the lease (`DISPATCHER_LEASE_SECONDS`, 120 by default), so the SMTP ones are short.

### Errors are classified, not just retried

A channel adapter says what kind of failure happened, and the dispatcher decides what to do:

| The adapter reports | Meaning | Action |
|---|---|---|
| A temporary error | Temporary | Retry with exponential backoff, capped |
| A permanent error | Retrying cannot help | Mark `dead` |

This is the **second place failed work can end up**, and it is separate from the RabbitMQ dead-letter queue:

| | What failed | Where it waits |
|---|---|---|
| `…-dlq` queue | The message could not be stored | RabbitMQ |
| `dead` status | It was stored, but the email could not be sent | `outbound_batch` table |

**Why two:** after intake succeeds the message is acknowledged and gone from RabbitMQ. From then on the database row is the only record of the work, so the failure is recorded there.

### One interface per channel

**Why:** queueing, retries and scheduling are the same for every channel; only the last step differs. Adding a provider means writing one adapter.

SMS, WhatsApp and push use a stand-in that logs the batch and sends nothing. Each adapter states how many recipients one call may carry.

### One typed email per notification

Each notification has its own typed email: a subject, a template and the data they need.

**Why:** the parts of one email sit together, and a notification without an email is caught before it runs.

**Why template files:** templates stay plain HTML files that are easy to edit, values are escaped by default, and a second file provides the Arabic version with a right-to-left layout. It runs in strict mode, so a missing value fails the send instead of mailing a blank.

**Why one recipient per email batch:** every email is personalized and sent on its own, so a retry never resends the ones that already went out.

Set `SMTP_URL` to send real mail. Without it, emails are logged without their body.

### Layers: services, handlers, policies

- **Services** orchestrate a use case.
- **Query handlers** read and write data.
- **Validation handlers** reject bad input.
- **Policies** make decisions, such as retry or give up.

**Why:** the rules that matter are plain classes with no database or network, so they can be tested directly and changed in one place.

**Trade-off:** more files than a small service strictly needs.

### Logging

One rule decides the level:

| Level | Meaning | Sent to Sentry |
|---|---|---|
| `error` | A person has to act: a dead batch, a dead-lettered message, rejected credentials | Yes |
| `warn` | Expected trouble that the system handles: a retry, a lost connection | No |
| `log` | Normal events | No |

**Why:** if retries raised alerts, the alerts would be noise and people would stop reading them.

Logs carry identifiers, not contents.

**Why:** the ids are enough to find the row, and no address or message body is written to the logs.

Database errors are rewritten before they are printed or reported.

**Why:** Postgres quotes the rejected values in its error message, so a duplicate key error can put a user's data into the logs. The message is replaced rather than filtered, keeping only the code, the constraint and the stack frames.

### Fail fast on configuration

All environment variables are validated at startup.

**Why:** a missing or contradictory setting stops the deployment immediately instead of failing later in production.

## Technology choices

Shared by every implementation. Language-specific choices are in each folder.

| Technology | Why |
|---|---|
| PostgreSQL | Transactions, `SKIP LOCKED`, partial indexes and JSONB in one store |
| RabbitMQ | Acknowledgements, time to live and dead-lettering for work queues |

## Known limitations

- **SMS, WhatsApp and push are not connected to a provider.** Their batches are logged and marked sent.
- **No user preferences or authentication.** The producer decides who receives what, and there is nothing to call but the health checks.
- **Delivery is at least once.** If a send succeeds but recording it keeps failing, it can be sent again.
- **Producers are not included.** The contracts are what they would use.
- **Attachments are inside the envelope.** An object store with a key in the envelope is the better design and is not built yet.
- **A broker outage can still lose messages.** The producer-side copy and the collector described under "When the broker itself is down" are not implemented, and this service has no lookup endpoint for them yet.

## Getting started

Start PostgreSQL, RabbitMQ and a test mail server:

```bash
docker compose up -d
```

Then follow the README of an implementation. Sent emails appear at http://localhost:8025.
