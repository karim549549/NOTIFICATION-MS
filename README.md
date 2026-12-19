# A notification service is not an SDK

The first email your app sends takes three lines of code. The millionth one can **take your checkout down**.

Think about what a modern app does besides its real job: a receipt, a password reset, a *your payment failed*, an SMS code, a push notification. Sending messages is so common that nobody designs it. You install the provider's SDK and call it right where the event happens, inside the *API handler*:

```ts
@Post('orders')
async placeOrder(@Body() dto: PlaceOrderDto, @CurrentUser() user: User) {
  const order = await this.orders.create(user.id, dto);
  await this.payments.charge(order);

  // Notifications, inside the request.
  await this.emailProvider.send({
    to: user.email,
    template: 'order-confirmed',
    data: { orderNumber: order.number, total: order.total },
  });
  await this.smsProvider.send({
    to: user.phone,
    body: `Order ${order.number} confirmed`,
  });
  await this.pushProvider.send({
    token: user.deviceToken,
    title: 'Order confirmed',
  });

  return order;
}
```

This is fine for 100 users, and it is fine for 1,000. It stops working at 1,000,000, because the request now waits for **three third parties**:

- **The request is blocked** for as long as the providers take. When one is slow, checkout is slow.
- **A provider outage becomes your outage.** The order was saved and the card was charged, then the email call failed. Did the request fail? Should the customer pay again?
- **Retries are your problem.** Every service that sends a notification needs its own retry, timeout and duplicate handling.
- **Providers leak everywhere.** Changing one means touching every service that imported its SDK.

> A notification is not something a request should do. It is something that has to *eventually happen*, even when things fail halfway.

So when your users grow and you need to unblock the request, you need a sending service that is both faster and more reliable. This is where a **notification microservice** comes in. Other services stop calling providers. They publish **one event** that says what happened and who should hear about it, and move on. The notification service takes it from there: it stores the work, retries it, and delivers it by email, SMS, WhatsApp or push.

## The ideal notification microservice

**It is a post office, not a business.** It takes an *envelope*, delivers it, and never asks why. So it:

- **knows nothing about your business:** it never hears the word *order*, only *what* to say, *to whom* and in *which language*
- **never looks anything up:** no call to a profile service for an address or a language, because a profile outage must not become a notification outage
- **needs no new code for a new notification:** only a new definition

And whatever happens around it, it has to be reliable. Each promise comes with the concept that keeps it, and a link to where this service does it:

- **The caller never waits.** *Event-driven messaging*: the producer states a fact and moves on. See [notifications as events](#notifications-as-events)
- **Nothing accepted is lost.** *Durable queues* and *atomic storage*: messages survive restarts, and everything one message needs is stored together or not at all. See [the queues](#the-queues-and-why-there-are-several) and [one transaction](#everything-from-one-message-in-one-transaction)
- **Repeats are harmless.** *At-least-once delivery* and *idempotency*: a message may arrive twice, so storing it twice changes nothing. See [publish first, acknowledge second](#publish-first-acknowledge-second) and [idempotent intake](#idempotent-intake)
- **Failures are retried politely, and hopeless ones are parked.** *Backoff* and *dead-letter queues*. See [deciding between retry and dead-letter](#deciding-between-retry-and-dead-letter)
- **Load is shared, and a dead worker costs nothing.** *Workers* and *leases*: many workers claim from one queue, and a claim expires if its worker dies. See [PostgreSQL as the delivery queue](#postgresql-as-the-delivery-queue) and [leases](#leases-instead-of-locks)

There is a working demo of it in more than one language, TypeScript with [NestJS](nestjs) and [Go](go), built from one [specification](spec) to show that the idea does not belong to a language or a framework.

> **A note on the word *ideal*.** This is a **starter template**, not what usually ships. Real systems change it: some add a list of settings to the envelope, and `priority` here is only one idea of how to set it. Others override settings on the service's side by business rules, such as {raising or lowering a priority, forcing sandbox mode, applying a consumer's own preferences, etc.}. That means the service knows about the business, and it is no longer a pure sender. Start from the ideal, and change what your use case needs.

The design follows what I have met as a software developer, and some of these problems happened to me on websites I work on. Underneath all of it is one question: **what happens when something fails halfway?** A broker restarts, a provider times out, a process dies mid-send, or the same message arrives twice. Most of the decisions below answer it.

## Notifications as events

There are several ways to decouple a request from sending a notification, and the most popular is to be **event-driven**. You treat the notification as an *event*: a fact such as {*order confirmed*, *password reset requested*, etc.}. The request fires it, and its job is done. It does not wait for the result, and the rest of the system reacts on its own.

Firing an event does not require microservices. Most frameworks let you fire one inside a single monolithic project and handle it in the same process. In this article the notification is a **separate microservice**, so the events have to cross from one service to another, and that takes messaging.

The roles are simple:

- a **producer** is a service that fires an event, and its job is done: the order service knows an order was confirmed, the auth service knows someone asked to reset a password, the payment service knows a card was declined
- the **consumer** is the notification service, which takes those events
- the **channel** is whatever carries them from one to the other

```mermaid
flowchart LR
    O[Order service] -->|order confirmed| C[Channel]
    A[Auth service] -->|password reset requested| C
    P[Payment service] -->|payment failed| C
    C --> N[Notification service]
```

Producers stay ignorant of everything after the channel: which provider sends the email, how often it retries, whether SMS is even enabled.

### The channel

The channel can be synchronous, such as {an HTTP call, a gRPC call, etc.}, or asynchronous, such as {a message queue, an event log, etc.}, and the two can be combined. Which one to use depends on your requirements, and choosing is outside the topic of this article. The most popular for notifications is asynchronous, because the producer publishes and moves on even while the service is slow or down. The illustration uses **RabbitMQ**, and **Kafka** would work as well.

**The channel itself can fail.** It does not happen often, but it does: a broker outage, a hosted plan that runs out of quota, a network split, a gRPC call that errors out. When it does, the message never reaches the service, and nobody sees it, because nothing was sent in the first place. Depending on what the notification was, a lost receipt or a lost reset code can cost real money. We will go through this in depth in [When the broker itself is down](#when-the-broker-itself-is-down).

Now the producer and the consumer need to agree on a message. Take the order service telling the notification service that an order is confirmed. One event, but many people need to hear about it, each in their own way: the customer who bought it, the supplier who has to prepare it, the inventory team who has to reserve the stock, and the delivery man who has to pick it up. That means several emails, to several audiences, over several channels.

That is the contract between the two services. We call it the **envelope**.

## The envelope

In most of the cases I have met, a service has plenty of other things to manage, so the code that sends a notification should be as small as possible. You should not have to fire several events just to get one order confirmation to every audience.

So I prefer **one envelope per request**. Confirming an order is a single envelope that defines who gets what, when, and on which channel:

```jsonc
{
  // 1. Identity: what this message is
  "messageId": "6f1f6f0e-5a49-4a43-9f3a-0f5f0a1f2b3c",
  "key": "order_confirmed",
  "occurredAt": "2026-12-19T10:00:00Z",

  // 2. Settings: how the whole message is handled
  "settings": { "priority": 500, "sandbox": false },

  // 3. Audiences: who hears about it, each with their own content
  "audiences": {
    "customer": {
      // 3a. Content: the values to show, and any files
      "data": { "orderNumber": "A-100", "total": "10.00", "link": "https://shop.test/orders/A-100" },
      "attachments": [{ "content": "<base64>", "filename": "invoice.pdf", "type": "application/pdf" }],

      // 3b. Recipients: per channel, with their own locale and extras
      "recipients": {
        "email": [{ "to": "customer@example.com", "locale": "en", "cc": ["accounts@example.com"] }],
        "push": [{ "to": "device-token-1", "locale": "ar" }]
      },

      // 3c. Timing: send later instead of now
      "sendAt": "2026-12-19T18:00:00Z"
    },
    "merchant": {
      "data": { "orderNumber": "A-100", "total": "10.00", "link": "https://shop.test/merchant/A-100" },
      "recipients": { "email": [{ "to": "shop@example.com", "locale": "en" }] }
    }
  }
}
```

| Category | Fields | Why it is there |
|---|---|---|
| **Identity** | `messageId`, `key`, `occurredAt` | `messageId` makes a repeated message recognizable, `key` names the notification, `occurredAt` says when the event happened |
| **Settings** | `priority`, `sandbox` | How urgent it is, and whether to store it without sending |
| **Audience** | `customer`, `merchant`, `admin` | One event can speak to several groups, each with its own content |
| **Content** | `data`, `attachments` | The values to show. The service looks nothing up |
| **Recipients** | `to`, `locale`, `cc`, `bcc`, `data` per channel | Who receives it, in which language, with personal values on top |
| **Timing** | `sendAt` | For the whole audience, or for one recipient |

Notice what is **not** in it: no user id to look up, no template id (in this demo), no provider name. The producer sends the values to show, and the service never has to ask anyone anything. That is the post office principle in practice. The reasons and trade-offs are in [one event in](#one-event-in-not-one-call-per-channel).

The handler from the introduction now ends like this:

```ts
@Post('orders')
async placeOrder(@Body() dto: PlaceOrderDto, @CurrentUser() user: User) {
  const order = await this.orders.create(user.id, dto);
  await this.payments.charge(order);

  await this.events.publish(orderConfirmed, { order, user });   // one envelope, then done

  return order;
}
```

### Templates

Templates can live in the service or at the provider, and that changes what the envelope carries.

- **In the service** ({Handlebars, Mustache, etc.}): the envelope carries only the `key`, which the service maps to a template. For example, in NestJS each notification can be a mail class registered under its key, and this demo does it that way. There is no template id.
- **At the provider** ({a SendGrid template, an SMS provider's stored template, etc.}): the provider owns the text, so the headache of building it is gone. The envelope then carries a **template id**, which the service passes to the provider with the request.

Each has a cost. Owning the templates makes your code heavier: you handle the HTML and the engine, and a real notification service can end up with 500 or 1,000 email templates. In return, typed mail classes can fail at **compile time** when a variable the template needs is missing. Keeping templates at the provider takes those files out of your codebase, but you lose that check, so a wrong variable only shows up when the message is sent.

### Attachments

In most real systems, files are not sent inside the envelope. The producer uploads them to cloud storage such as {S3, Azure Blob Storage, etc.}, and the envelope carries only the **URL or key**, so messages stay small. What the service does with it depends on the case: put just the link in the email or SMS, since big attachments make an email heavy and more likely to land in spam, or download the file and attach it when it has to arrive with the email, like an invoice.

Here I took the simple route and put the file in the envelope as base64. I would recommend against it, but whether a storage service is worth it depends on your use case.

> **A note on the shared contract.** The envelope schema and the list of notifications usually live in a **shared package**, for example {a Zod schema, a JSON Schema file, etc.} published to {npm, a private registry, etc.}, that producers and the consumer both install. Producers get a typed builder, and the consumer parses with the same schema. This is my preferred approach, but it depends on your architecture.

## The consumer

The message has been published, and now the notification service takes over. The consumer takes it from the channel and **parses** it with the shared schema. If it parses, the consumer hands it to the **ingestion** service, which is covered in the next section.

But a message can fail, at parsing or later, for many reasons:

- the body is not valid JSON, or does not match the schema
- it names a notification, an audience or a channel this service does not know
- the database is down when the service tries to store it

**What happens to it then?** Dropping it would put us back where we started: a failure that nobody sees and nobody can retry, exactly like an SDK call that failed inside a request. So there are two options.

**Option 1: keep retrying until it succeeds.** This is simple, but it keeps the server under load until every message has succeeded, whatever the reason it failed. If the reason is *permanent*, such as {bad JSON, an unknown key, etc.}, trying again consumes resources for nothing, because the answer will never change. You can use any retry technique, such as {an immediate requeue, delayed retries with backoff, etc.}, and the problem stays.

**Option 2: park it in a dead-letter queue.** The failed message goes to a separate queue instead of being retried, and it waits there. Nothing is lost, but nothing fixes itself either, and even a failure that would have passed a minute later needs a person.

### The dead-letter queue

> A **dead-letter queue** (DLQ) is a queue where failed messages are parked instead of lost.

```mermaid
flowchart LR
    C[Consumer] -->|failed| D[Dead-letter queue]
```

**Why it matters:**

- **Nothing disappears.** The failed message is kept with everything needed to understand it.
- **A broken message cannot loop.** Without a place to park it, a message that can never succeed is read again and again, or thrown away.
- **You decide later.** You can fix the cause first, and retry afterwards.

### Combining the two

**Or combine them.** This is the most popular pattern, and the one I use in most cases. Decide whether the reason is permanent. If it is, push the message straight to the dead-letter queue. If it is not, keep retrying.

This is illustration code, simplified from the NestJS version:

```ts
try {
  const envelope = this.parse(message);          // JSON, then the shared schema
  await this.ingestionService.ingest(envelope);  // store it
} catch (error) {
  await this.onFailure(channel, message, error, messageId);
  return;
}
channel.ack(message);
```

A small policy decides whether the failure is permanent, and what to do next:

```ts
classify(error: unknown): EnvelopeFailure {
  if (error instanceof ZodError) {
    return { permanent: true, reason: 'schema-validation' };
  }
  const permanent =
    error instanceof SyntaxError ||
    error instanceof InvalidEnvelopeException ||
    isPermanentDatabaseError(error);
  return { permanent, reason: permanent ? 'permanent-failure' : 'intake-failure' };
}

decide(attempt: number, permanent: boolean): EnvelopeRetryDecision {
  if (permanent || attempt > this.delays.length) return { outcome: 'dead' };
  return { outcome: 'retry', delayMs: this.delays[attempt - 1] };
}
```

## Ingestion

The consumer does one more thing: it calls the **ingestion** service, and from there on the consumer is only a messenger. Ingestion is where the service starts processing the envelope, and its first job is simple: **store the request as it came** in the database, so that from this point nothing depends on the broker anymore.

### Why store it instead of sending it

This is the real difference between an SDK call and a notification service. An SDK call does the work **now**, inside the request. Ingestion **stores the work and does it later**, and that one choice gives us:

- **Asynchronous.** Nothing is bound to the moment the message arrived. The consumer finishes quickly, and sending happens at its own pace.
- **Resilient.** A failed send loses nothing, because the request is already stored. We can process it as many times as we need.
- **History.** Every request stays, with what was asked, when, and what happened to it.

**Do you need a database for this?** Not necessarily. Many systems keep the work in a queue and let it retry there, since most modern queues support retries and come with a dashboard. That works. I prefer my own database and my own dashboard over the requests, for three reasons:

- **Visibility.** I can track which requests failed and which succeeded, one by one or as a group.
- **Room to grow.** The dispatcher works over the stored requests, and later it can add {scheduling, priorities, filters, etc.}, which a queue does not give you.
- **Cost.** Keeping rows in a database is usually cheaper than keeping the same messages in broker queues.

### The pre-processing step

Storing is only half of it. Between the stored request and the [**dispatcher**](#postgresql-as-the-delivery-queue), which sends it and is the next section, there is a step where the envelope is prepared. Any {pipe, method, rule, etc.} that has to manipulate the envelope before it is ready to send belongs here.

This is the place to decide the shape of the work: process the envelope as a single unit, or split it into **batches**. Doing it here has one big advantage: it is encapsulated **once, in the service**, instead of being repeated by every service that sends a notification.

In this demo the step is minimal. It splits the audiences and recipients into batches, and each channel has a cap on how many recipients one batch can hold, because providers limit this. For example, {a bulk email provider that accepts up to 1,000 recipients per call, etc.}.

Real systems usually put more logic here, such as {sandbox filters, user settings, etc.}. If users have settings, for example a user who opted out of email, this is where I prefer to apply them: the envelope is filtered once, before anything is queued for sending.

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

### No shared database

**Services share messages, never tables.**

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

The fix is to **never make the broker the only copy**:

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

### The queues, and why there are several

With the default settings the service declares **five queues**:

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

Only **one** of them is a dead-letter queue (DLQ) in the usual sense. The retry queues use RabbitMQ's dead-lettering feature for a different job: *as a timer*.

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

**Logs carry identifiers, not contents.**

**Why:** the ids are enough to find the row, and no address or message body is written to the logs.

**Database errors are rewritten before they are printed or reported.**

**Why:** Postgres quotes the rejected values in its error message, so a duplicate key error can put a user's data into the logs. The message is replaced rather than filtered, keeping only the code, the constraint and the stack frames.

### Fail fast on configuration

All environment variables are **validated at startup**.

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
- **A broker outage can still lose messages.** The producer-side copy and the collector described under "When the broker itself is down" are not implemented, and this service has no lookup endpoint for them yet.

## Getting started

Start PostgreSQL, RabbitMQ and a test mail server:

```bash
docker compose up -d
```

Then follow the README of an implementation: [TypeScript with NestJS](nestjs) or [Go](go). Both follow the same [specification](spec). Sent emails appear at http://localhost:8025.
