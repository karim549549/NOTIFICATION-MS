# NOTIFICATION-MS

A notification microservice built with NestJS and TypeScript. Other services publish one event, and this service turns it into in-app notifications and emails.

It is built around one question: **what happens when something fails halfway?** A broker restarts, a provider times out, a process dies mid-send, or the same message arrives twice. Most of the decisions below answer it.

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
    D --> S[SendGrid]
    B[Calling backend] -->|HTTP + API key| API[Inbox, preferences, OTP]
    API --> DB
    API --> R[(Redis)]
    API --> W[Unifonic WhatsApp]
```

Intake and sending are separate on purpose. Intake only records what has to happen, so it stays fast and does not depend on any email provider being up. Sending reads that record at its own pace.

## Features

- Event intake over RabbitMQ with delayed retries and a dead-letter queue
- Batched email delivery through SendGrid, with automatic splitting of rejected batches
- A Postgres-backed delivery queue with priorities, leases and exponential backoff
- In-app inbox with unread counts, read state and scheduled archiving
- Per-user notification preferences
- WhatsApp one-time password verification through Unifonic
- Health checks, OpenAPI documentation and Sentry error reporting

## Design decisions

### One event in, not one call per channel

A producer says *what happened* and who should hear about it. This service decides how it is stored and delivered.

**Why:** producers stay unaware of providers, batching and retries. Changing any of those touches one service instead of every producer.

**Trade-off:** producers and this service must agree on the message shape.

### Notification definitions as a shared contract

Each notification is declared once in [`src/contracts`](src/contracts): its key, category, audiences, the channels a user may switch off, the entity ids it needs and its email templates.

In a microservice system this code belongs in a **shared package** that producers and this service both install. Here it lives inside the repository to keep the project self-contained. It imports nothing from the rest of the service, so it can be moved out as it is.

**Why:** a producer gets type checking and an envelope builder instead of hand-writing JSON, and both sides read the same definition. The service still validates every message with Zod, because a producer may be running an older version of the package.

**Trade-off:** adding a notification means releasing the package and redeploying its users.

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

```ts
await channel.assertQueue(`${queue}.retry.${delay}`, {
  durable: true,
  arguments: {
    'x-message-ttl': delay,
    'x-dead-letter-exchange': '',
    'x-dead-letter-routing-key': queue,
  },
});
await channel.assertQueue(`${queue}-dlq`, { durable: true });
```

Nothing consumes a retry queue, so a message sits there until its time to live runs out. RabbitMQ then "dead-letters" it, and the routing key points back at the main queue.

**Why not requeue immediately?** If the database is down, an immediate requeue fails again at once, thousands of times, and burns CPU and logs.

**Why one retry queue per delay?** RabbitMQ only expires messages from the head of a queue. In a shared queue, a 30 minute message at the front would hold back a 30 second message behind it.

**Why a separate dead-letter queue?** Without it, a message that can never succeed either loops for ever or is thrown away. Parking it keeps the evidence, and it can be republished once the cause is fixed.

### Deciding between retry and dead-letter

```ts
const permanent =
  error instanceof SyntaxError ||
  error instanceof InvalidEnvelopeException ||
  error instanceof ZodError ||
  (typeof code === 'string' && /^(22|23)/.test(code));
```

```ts
decide(attempt: number, permanent: boolean): EnvelopeRetryDecision {
  if (permanent || attempt > this.delays.length) return { outcome: 'dead' };
  return { outcome: 'retry', delayMs: this.delays[attempt - 1] };
}
```

**Why:** bad JSON stays bad however often it is read. Postgres error classes 22 (invalid data) and 23 (constraint violation) are the same: the data is wrong, not the moment. Everything else, such as a lost connection, deserves another try.

The attempt number travels with the message in an `x-attempt` header, so any instance can continue where another stopped.

### Publish first, acknowledge second

```ts
await new Promise<void>((resolve, reject) => {
  channel.sendToQueue(destination, message.content, options, (publishError) => {
    /* resolve or reject on the broker's confirmation */
  });
});
channel.ack(message);
```

**Why:** acknowledging removes the original. If that happened before the broker confirmed the copy, a crash in between would lose the message. The opposite order can at worst duplicate it, and duplicates are handled below.

### Idempotent intake

A unique key on `(message_id, audience)` means a redelivered message is skipped.

```ts
const result = await manager
  .createQueryBuilder()
  .insert()
  .into(NotificationRequest)
  .values(input)
  .orIgnore()
  .returning('id')
  .execute();

return rows[0]?.id ?? null;
```

A `null` id means this message was already stored, so ingestion stops there.

**Why:** brokers deliver *at least once*. Making the database enforce uniqueness is safe even when two instances process the same message at the same moment, which a "check, then insert" would not be.

### Everything from one message in one transaction

The request, the inbox rows and the email batches are committed together.

```ts
await this.transactionManager.run((manager) =>
  Promise.all(
    Object.values(Audience).map((audience) =>
      this.storeAudience(manager, envelope, definition, audience),
    ),
  ),
);
```

**Why:** there is never a state where the in-app notification exists but the email was forgotten. Writing to the database and then publishing to a second queue could fail between the two steps.

### PostgreSQL as the delivery queue

Email batches are rows, and dispatcher loops claim them in one statement:

```sql
UPDATE "outbound_batch" AS b
   SET "status" = 'sending',
       "attempts" = b."attempts" + 1,
       "locked_until" = now() + make_interval(secs => $lease)
  FROM (
    SELECT "id" FROM "outbound_batch"
     WHERE "channel" = ANY($channels)
       AND (("status" = 'pending' AND "next_attempt_at" <= now())
         OR ("status" = 'sending' AND "locked_until" < now()))
     ORDER BY "priority" DESC, "next_attempt_at"
     LIMIT $limit
       FOR UPDATE SKIP LOCKED
  ) AS due
 WHERE b."id" = due."id"
RETURNING b."id"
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

**Trade-off:** a send that outlives its lease can happen twice, so startup refuses that configuration:

```ts
export const envSchema = variablesSchema.refine(
  (env) =>
    env.DISPATCHER_LEASE_SECONDS * 1000 >=
    env.SENDGRID_TIMEOUT_MS + LEASE_MARGIN_MS,
);
```

### Errors are classified, not just retried

| Failure | Action | Why |
|---|---|---|
| Network error, 408, 429, 5xx | Retry with exponential backoff, capped | Likely to pass later, and backing off avoids hammering a struggling provider |
| 400 or 413 | Split the batch in two | One bad address should not block everyone else; halving isolates it |
| Other 4xx | Mark `dead` | Retrying cannot fix it |

```ts
if (error instanceof BatchRejectedException && batch.recipients.length > 1) {
  await this.deliveryService.split(batch, reason);
  return;
}
```

```ts
if (permanent || attempts >= retryMaxAttempts) return { outcome: 'dead' };

const delay = Math.min(
  retryBaseDelayMs * 2 ** (attempts - 1),
  retryMaxDelayMs,
);
```

This is the **second place failed work can end up**, and it is separate from the RabbitMQ dead-letter queue:

| | What failed | Where it waits |
|---|---|---|
| `…-dlq` queue | The message could not be stored | RabbitMQ |
| `dead` status | It was stored, but the email could not be sent | `outbound_batch` table |

**Why two:** after intake succeeds the message is acknowledged and gone from RabbitMQ. From then on the database row is the only record of the work, so the failure is recorded there.

### Delivery behind an interface

The dispatcher depends on an `EmailTransport` abstraction, and SendGrid is one implementation.

**Why:** the provider can be replaced or faked in tests without touching retry logic.

### Layers: services, handlers, policies

- **Services** orchestrate a use case.
- **Query handlers** read and write data.
- **Validation handlers** reject bad input.
- **Policies** make decisions, such as retry or give up.

**Why:** the rules that matter are plain classes with no database or network, so they can be tested directly and changed in one place.

**Trade-off:** more files than a small service strictly needs.

### Inbox storage

One group row holds what a set of recipients share, and each user gets a small row of their own. Old rows move to an archive table on a schedule.

**Why:** shared data is not repeated per user, and the live table stays small. Partial indexes for read and unread rows match the way the inbox is queried.

### Preferences store choices, not defaults

A row is only needed when a user changes something. No row means enabled.

**Why:** a new notification type works for every existing user without a data migration. `UNIQUE NULLS NOT DISTINCT` makes "no company" count as a value, so upserts cannot create duplicates.

### Logging

One rule decides the level:

| Level | Meaning | Sent to Sentry |
|---|---|---|
| `error` | A person has to act: a dead batch, a dead-lettered message, rejected credentials | Yes |
| `warn` | Expected trouble that the system handles: a retry, a lost connection | No |
| `log` | Normal events | No |

**Why:** if retries raised alerts, the alerts would be noise and people would stop reading them.

Logs carry identifiers, not contents:

```ts
this.logger.error('Delivery batch is dead', error, {
  batchId: batch.id,
  requestId: batch.requestId,
  attempts: batch.attempts,
  reason,
});
```

**Why:** the ids are enough to find the row, and no address or message body is written to the logs.

Database errors are rewritten before they are printed or reported:

```ts
const safe = new Error(
  `Query failed (code ${code ?? 'unknown'}, constraint ${constraint ?? 'none'})`,
);
```

**Why:** Postgres quotes the rejected values in its error message, so a duplicate key error can put a user's data into the logs. The message is replaced rather than filtered, keeping only the code, the constraint and the stack frames.

The same care applies to unhandled HTTP errors, which log the method and path without the query string:

```ts
`Unhandled exception on ${request.method} ${request.url.split('?', 1)[0]}`
```

The caller receives a generic `Internal server error`, never the real one. Sentry is initialised in `instrument.ts`, imported first in `main.ts`, so it can instrument modules as they load.

### Security

- The HTTP API is meant for one trusted backend and checks a shared API key using a timing-safe comparison.
- A Cognito JWT guard is applied globally, so a new route is protected unless it explicitly opts out.
- Phone numbers are masked before they are logged.

```ts
if (
  expectedBytes.length !== receivedBytes.length ||
  !timingSafeEqual(expectedBytes, receivedBytes)
) {
  throw new UnauthorizedException();
}
```

**Why timing-safe:** a normal string comparison stops at the first different character, so response times can leak how much of a key is correct.

### Fail fast on configuration

All environment variables are validated at startup.

**Why:** a missing or contradictory setting stops the deployment immediately instead of failing later in production.

## Technology choices

| Technology | Why |
|---|---|
| TypeScript | Message contracts are checked at compile time on both sides |
| NestJS | Modules and dependency injection give clear boundaries and easy test doubles |
| PostgreSQL | Transactions, `SKIP LOCKED`, partial indexes and JSONB in one store |
| TypeORM | Versioned migrations and entities, with raw SQL where the query matters |
| Redis | One-time passwords and rate counters are short-lived and expire by themselves |
| RabbitMQ | Acknowledgements, time to live and dead-lettering for work queues |
| Zod | One schema gives runtime validation, types and API documentation |
| Jest with PGlite | Database tests run against real Postgres behaviour without a server |
| Docker | The same Node.js 22 runtime everywhere |

## Known limitations

- **Delivery is at least once.** If a send succeeds but recording it keeps failing, the batch can be sent again.
- **Only email is dispatched.** WhatsApp is used for one-time passwords, not for notifications.
- **Email preferences are not yet applied at intake.** Opt-outs are enforced for in-app notifications only.
- **One sample notification** (`event_cancelled`) is defined, with placeholder SendGrid template ids.

## Getting started

Requires Node.js 22, PostgreSQL 15 or later, Redis and RabbitMQ.

```bash
npm install
cp .env.example .env
npm run build
npm run migration:run
npm run start:dev
```

Fill in `.env` before running the migrations. Set `DISPATCHER_ENABLED=true` to send queued emails. The API documentation is served at `/api-doc`.

## Tests

```bash
npm test
```
