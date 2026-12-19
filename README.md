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

This is fine for 100 users, and it is fine for 1,000. At 1,000,000 something is always slow or down, and the request now waits for **three third parties** you do not control:

- **The request is blocked** for as long as the providers take. When one is slow, checkout is slow.
- **A provider outage becomes your outage.** The order was saved and the card was charged, then the email call failed. Did the request fail? Should the customer pay again?
- **Retries are your problem.** Every service that sends a notification needs its own retry, timeout and duplicate handling.
- **Providers leak everywhere.** Changing one means touching every service that imported its SDK.

> A notification is not something a request should do. It is something that has to *eventually happen*, even when things fail halfway.

So when your users grow and you need to unblock the request, you need a sending service that is both faster and more reliable. This is where a **notification microservice** comes in. Other services stop calling providers. They publish **one event** that says what happened and who should hear about it, and move on. The notification service takes it from there: it stores the work, retries it, and delivers it by email, SMS, WhatsApp or push.

## The ideal notification microservice

**It is a post office, not a business.** It takes an *envelope*, delivers it, and never asks why. So it:

- **does not depend on your business:** it never loads an order, a user or a setting. It does know a *catalogue* of notifications, where a key such as `order_confirmed` maps to a template, but only as names. The envelope carries *what* to say, *to whom* and in *which language*
- **never looks anything up:** no call to a profile service for an address or a language, because a profile outage must not become a notification outage
- **needs no new code for a new notification:** only a new definition

And whatever happens around it, it has to be reliable. Each promise comes with the concept that keeps it, and where it applies:

- **The caller never waits.** *Event-driven messaging*: the producer states a fact and moves on. See [notifications as events](#notifications-as-events)
- **Nothing accepted is lost.** *Durable queues* and *atomic storage*: messages survive restarts, and everything one message needs is stored together or not at all. See [ingestion](#ingestion) and [the Nightcrawler](#the-nightcrawler)
- **Repeats are harmless at intake.** *At-least-once delivery* and *idempotency*: a message may arrive twice, so storing it twice changes nothing. Sending to a provider is still at-least-once, as [the dispatcher](#delivery-guarantees) explains
- **Failures are retried politely, and hopeless ones are parked.** *Backoff* and *dead-letter queues*. See [the consumer](#the-consumer)
- **Load is shared, and a dead worker costs nothing.** *Workers* and *leases*: many workers claim from one queue, and a claim expires if its worker dies. See [the dispatcher](#the-dispatcher)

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

Producers stay ignorant of everything after the channel: which provider sends the email, how often it retries, whether SMS is even enabled.

### The channel

The channel can be synchronous, such as {an HTTP call, a gRPC call, etc.}, or asynchronous, such as {a message queue, an event log, etc.}, and the two can be combined. Which one to use depends on your requirements, and choosing is outside the topic of this article. The most popular for notifications is asynchronous, because the producer publishes and moves on even while the service is slow or down. The illustration uses **RabbitMQ**, and **Kafka** would work as well.

**The channel itself can fail.** It does not happen often, but it does: a broker outage, a hosted plan that runs out of quota, a network split, a gRPC call that errors out. When it does, the message never reaches the service, and nobody sees it, because nothing was sent in the first place. Depending on what the notification was, a lost receipt or a lost reset code can cost real money.

There is a quieter version of the same problem on the producer's side: **the business change and the event are two separate writes.** The order is saved, and then the event is published. If the process dies in between, or the publish fails, the order exists and the event never does. This is the *dual-write problem*, and the established fix is the [transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html): write the event to the producer's own database in the same transaction as the business change, and publish it from there. [The Nightcrawler](#the-nightcrawler) builds on the same idea.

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

Notice what is **not** in it: no user id to look up, no template id (in this demo), no provider name. The producer sends the values to show, and the service never has to ask anyone anything. That is the post office principle in practice.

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

The message has been published, and now the notification service takes over. The consumer takes it from the channel and **parses** it with the shared schema. If it parses, the consumer hands it on. In the simplest case that is the sender itself, and in this demo it is an **ingestion** step, covered in the next section.

But a message can fail, at parsing or later, for many reasons:

- the body is not valid JSON, or does not match the schema
- it names a notification, an audience or a channel this service does not know
- the database is down when the service tries to store it

**What happens to it then?** Dropping it would put us back where we started: a failure that nobody sees and nobody can retry, exactly like an SDK call that failed inside a request. So there are two options.

**Option 1: keep retrying until it succeeds.** This is simple, but it keeps the server under load until every message has succeeded, whatever the reason it failed. If the reason is *permanent*, such as {bad JSON, an unknown key, etc.}, trying again consumes resources for nothing, because the answer will never change. You can use any retry technique, such as {an immediate requeue, delayed retries with backoff, etc.}, and the problem stays.

**Option 2: park it in a dead-letter queue.** The failed message goes to a separate queue instead of being retried, and it waits there. Nothing is lost, but nothing fixes itself either, and even a failure that would have passed a minute later needs a person.

### The dead-letter queue

> A **dead-letter queue** (DLQ) is a queue where failed messages are parked instead of lost.

**Why it matters:**

- **Nothing disappears.** The failed message is kept with everything needed to understand it.
- **A broken message cannot loop.** Without a place to park it, a message that can never succeed is read again and again, or thrown away.
- **You decide later.** You can fix the cause first, and retry afterwards.

### Combining the two

**Or combine them.** This is the most popular pattern, and the one I use in most cases. Decide whether the reason is permanent. If it is, push the message straight to the dead-letter queue. If it is not, keep retrying.

![The consumer reads a message and acknowledges it when it is stored. When it fails, a permanent failure or used-up retries go to the dead-letter queue, and anything else goes to a retry queue and back to the main queue after a delay](docs/diagrams/consumer-decision.png)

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

Once the consumer has parsed a message, it is ready to send, and **in most use cases you can stop here**. The consumer parses it and a worker picks it up and sends it. That works because most message queues already give you what the rest of this article needs:

- **Many workers on one queue.** Add as many consumers as you want, and each message goes to one of them, such as {a RabbitMQ queue, a Kafka consumer group, an SQS queue, etc.}
- **Retries.** A failed message comes back after a delay.
- **A dead-letter queue.** What can never succeed is kept and not lost, as in the last section.

So you can start processing right away, and you will not lose track of anything. A step that adds nothing would be redundant and would not belong in this demo, so here is what the extra step brings, and each of these is something a plain queue does not do by itself:

- **Prepared envelopes.** Batching, filters and user settings are applied once, in the service.
- **State per send.** One envelope can mean several sends. If the second one fails and the whole message is retried, the first recipient gets it twice. Keeping the state of each send in its own row means only the failed one is retried. Without a database you can instead split the envelope into one message per send, which works too.
- **A record of every request.** *Did the customer get the receipt?* A broker cannot be searched or counted, and a table can. You can build your own dashboard over it, to track requests one by one or as a group.
- **Time control.** A message scheduled for next week, or a retry in 30 minutes, is awkward as a broker timer and is one column in a table.
- **Control over sending.** {Rate limits, priorities, opt-outs, etc.} are easy to apply over stored rows, and the dispatcher can grow to add them later.
- **Cost.** Keeping rows can be cheaper than keeping the same messages in broker queues, depending on your provider and your volume. Measure it for your case.

If you need one of them, add the step. If you need none, skip it and keep the simple path:

![Two paths from the queue to the providers. Queue only: the consumer parses and prepares, and workers send. With a database: ingestion prepares and stores, and a dispatcher sends from the database](docs/diagrams/ingestion-two-paths.png)

**What the table costs.** It is not free. Workers *poll* it, so a new row waits a moment before it is picked up, and at very high volume the claim query and the cleanup of finished rows become real work for the database. A broker pushes messages to workers as they arrive and is built for throughput. If every second counts, as with {OTP codes, chat messages, etc.}, or the volume is very high, the queue-only path may serve you better.

The step does two jobs, and they are separate: **preparing** the envelope and **storing** it. You can do the first without the second.

### The pre-processing step

Between the consumer and the sender there is a step where the envelope is **prepared**. Any {pipe, method, rule, etc.} that has to manipulate the envelope before it is ready to send belongs here.

This is the place to decide the shape of the work: process the envelope as a single unit, or split it into **batches**. Doing it here has one big advantage: it is encapsulated **once, in the service**, instead of being repeated by every service that sends a notification.

In this demo the step is minimal. It splits the audiences and recipients into batches, and each channel has a cap on how many recipients one batch can hold, because providers limit this. For example, {a bulk email provider that accepts up to 1,000 recipients per call, etc.}.

From the NestJS version, simplified. First the recipients are cleaned:

```ts
toRecipients(channel: Channel, recipients: Recipient[] = []): DeliveryRecipient[] {
  const unique = new Map<string, DeliveryRecipient>();
  for (const recipient of recipients) {
    const to = recipient.to.trim();
    const address = channel === Channel.Email ? to.toLowerCase() : to;
    unique.set(address, {                      // the last entry for an address wins
      address,
      locale: recipient.locale,
      cc: recipient.cc?.map((cc) => ({ address: cc })),
      bcc: recipient.bcc?.map((bcc) => ({ address: bcc })),
      personalization: recipient.data,
      sendAt: recipient.sendAt ? new Date(recipient.sendAt) : undefined,
    });
  }
  return [...unique.values()];
}
```

A batch carries one locale and one send time, so the recipients are grouped first, and then each group is cut into batches the provider accepts:

```ts
const groups = new Map<string, DeliveryRecipient[]>();
for (const recipient of recipients) {
  const key = `${recipient.locale}|${recipient.sendAt ?? sendAt ?? ''}`;
  groups.set(key, [...(groups.get(key) ?? []), recipient]);
}
const batches = [...groups.values()].flatMap((group) => cutByAddresses(group, limit));

cutByAddresses(recipients: DeliveryRecipient[], limit: number): DeliveryRecipient[][] {
  const batches: DeliveryRecipient[][] = [];
  let current: DeliveryRecipient[] = [];
  let addresses = 0;

  for (const recipient of recipients) {
    const weight = 1 + (recipient.cc?.length ?? 0) + (recipient.bcc?.length ?? 0);   // copies count too
    if (current.length > 0 && addresses + weight > limit) {                           // the provider's cap
      batches.push(current);
      current = [];
      addresses = 0;
    }
    current.push(recipient);       // a recipient is never split, so one over the cap gets its own batch
    addresses += weight;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
```

For the envelope shown earlier, the result is one stored request and three batches, which the [dispatcher](#the-dispatcher) then sends:

![One envelope is stored as a request, then split into three batches: customer email, customer push and merchant email, which go to the dispatcher](docs/diagrams/ingestion-batches.png)

Real systems usually put more logic here, such as {sandbox filters, user settings, etc.}. If users have settings, for example a user who opted out of email, this is where I prefer to apply them: the envelope is filtered once, before anything is queued for sending.

## The dispatcher

The request is stored and prepared, so now it is time for the **dispatcher**: the workers that pick the batches up and send them.

### The table is also the queue

The table that holds the prepared batches doubles as the **queue** the workers read from. How rows are picked is up to you: order them, filter them and hold them back with any rule you can express over their columns, such as {priority, send time, channel, retry delay, etc.}. For example, you might send an OTP code before an order confirmation. This demo orders by priority and send time.

A worker claims the due rows in one statement, in whatever order you defined. Two guards keep that safe with many workers: rows another worker has claimed are skipped, and every claim is a **lease** that expires, so a worker that dies does not hold its rows forever.

### Workers

Most languages can run work in parallel or concurrently, and you use what yours gives you. In Go that is **goroutines**. In NestJS, which runs on Node, the demo simulates it with a **worker class**, the dispatcher: a few pollers that each loop, claim a handful of batches, send them in parallel, and wait when there is nothing to do. How many run, and how many batches each claims, are settings.

For each batch the worker uses the delivery module to send it and track the result. It marks the batch *sent*, or records the failure and asks the retry policy what to do. That is the same retry-or-park idea as in the consumer, one layer down: a temporary failure is retried later with a growing delay, and a permanent one, or too many attempts, ends as *dead*.

This is illustration code, simplified from the NestJS version:

```ts
const batches = await this.deliveryService.dequeue(batchSize, leaseSeconds);
await Promise.all(batches.map((batch) => this.deliver(batch)));   // send, then mark sent or failed
```

```ts
decide(attempts: number, permanent: boolean, now: Date): DeliveryRetryDecision {
  if (permanent || attempts >= maxAttempts) return { outcome: 'dead' };
  const delay = Math.min(baseDelayMs * 2 ** (attempts - 1), maxDelayMs);   // 30 s, 1 min, 2 min, ...
  return { outcome: 'retry', nextAttemptAt: new Date(now.getTime() + delay) };
}
```

The worker also has to tell a **temporary** failure from a **permanent** one, and the transport does it. In this demo the email transport treats a bad template, and any error the mail library marks as permanent, as permanent, and everything else as temporary. With a real provider the usual split is {an invalid address or a rejected request as permanent; a timeout, a rate limit or a server error as temporary, etc.}.

The delay in `decide` grows exponentially, but it has no **jitter**. If a provider goes down and a thousand batches fail together, they all retry in the same second and can knock it down again. Adding a small random spread to each delay avoids that ([AWS explains why](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)). This demo does not do it.

**The dispatcher is also where provider quirks live.** For example, some email providers currently fail a whole batch when one address in it is bad. A dispatcher can handle that by splitting the failed batch in half and retrying each half, until the bad address is cornered and the rest are sent. That is a limit of today's providers, and it may go away if they start reporting which addresses failed, so you retry only those. This demo does not need it, because its email transport sends one recipient per batch.

### Delivery guarantees

A **lease** protects against a dead worker, and it has a cost. If a worker is only *slow* and its lease runs out in the middle of a send, another worker claims the same batch and sends it again. So keep the lease longer than the slowest send you expect (this demo's default is 120 seconds). Recording a result is guarded too: a batch can only be marked sent or failed while it is still *sending*, so a late worker cannot overwrite a batch that is already finished.

This is one case of a bigger rule. The worker sends, and then it marks the batch as sent. If it dies between the two, the batch is sent again. A provider cannot take part in our transaction, so **no design can promise exactly-once delivery to a provider**. What you can promise is **at-least-once**, and you make a repeat rare and harmless. This demo passes the batch id to the provider as an idempotency key, which helps only if the provider honors one.

> **A note on dead rows.** A batch that ends as *dead* stays in the table with its last error, so the table works as a dead-letter queue. What you do with those rows is a preference: put a **dashboard** over them, or query the database directly to see what went wrong and re-trigger them, by hand, on a schedule or by a rule. I do the first in some cases and not in others. This demo has no dashboard.

## The Nightcrawler

Now you have a notification microservice, and there is one more point I want to add. It happens rarely, but I have met it in my own experience with notification microservices: **what if the channel between the services itself breaks?** We saw it in [the channel](#the-channel): the message never arrives, and nobody notices.

This is where the **Nightcrawler** comes in.

![A producer stores each envelope in its own database before publishing, and the Nightcrawler republishes the ones that did not arrive](docs/diagrams/broker-outage-collector.png)

1. **The producer also stores the request before sending it**, in its own table. The envelope now lives in more than one place, and not only in the channel.
2. **The Nightcrawler** is a cron service, or any periodic function, that runs whenever the system has idle time. It reads the producers' stored envelopes and asks the notification microservice which of them reached it, matching by `messageId`. The notification microservice manages that lookup.
3. For the envelopes that reached it, the Nightcrawler deletes the producer's copy. For the difference, the ones that did not, it sends them again, so the notification microservice processes them. This is safe because the service skips a `messageId` it has already stored.

**What it buys you.** More resilience over the channel itself. You are no longer coupled to whatever channel you use, because when it breaks, nothing is lost.

**A circuit breaker, as a bonus.** In some cases the same idea lets you add a **circuit breaker** on the producer side: when the channel stops responding, stop publishing to it, since the envelope is already stored and the Nightcrawler will catch up later. That offloads work from the server. Instead of sending message after message for hours while every one of them fails, the producer stops trying, and loses nothing.

**What it guarantees, and what it does not:**

- **Eventually, not instantly.** An envelope the channel dropped is republished the next time the Nightcrawler runs, so the delay can be as long as its interval. It is a safety net, not a second path for time-critical messages.
- **Only if the first write is safe.** The producer must store the envelope in the *same transaction* as the business change. Storing it in a separate step brings the dual-write gap back.
- **It checks arrival, not delivery.** It asks whether the notification service *received* the envelope, not whether the email was sent. After that, the dispatcher takes over.
- **Late can be wrong.** An OTP code republished hours later is useless. Give such envelopes an expiry, and let the Nightcrawler drop what is too old.
- **Repeats are possible, and safe.** It may republish something that was still in flight, and the service skips a `messageId` it has already stored. The order between messages is not preserved.

**Trade-off:** an extra write and a table to clean up for every notification, and a lookup endpoint on the notification microservice.

**Not built in this demo:** the producer-side table, the Nightcrawler and the lookup endpoint. Producers are outside this repository, so this describes what they should do.

*In the diagram, dashed shapes are proposed and not built in this demo.*

> **A note on where it lives.** Here the Nightcrawler runs inside the notification microservice, so it is coupled to it. You could move it out into a separate **management unit** that looks after the channels across the whole platform. That is a more complex system, with one more layer between all the services, and it is rarely introduced. I have never met a case where it was useful, maybe because I have not worked at that scale. So this is a limitation of the design, and I would start with the simple version.

## The full system

Put together, one notification travels through several services, and every stop has a way to fail without losing it:

![The full system: other microservices store each envelope and publish it to a message broker. The consumer parses it and either hands it to ingestion, sends a temporary failure to a retry queue, or parks a permanent failure in the dead-letter queue. Ingestion stores the request in the database, the dispatcher claims batches from it and sends them to the providers, and the Nightcrawler republishes envelopes that never arrived](docs/diagrams/full-system.png)

*Dashed shapes are proposed and not built in this demo.*

## Limitations

- **Sending is at-least-once.** A provider can receive the same batch twice, as [the dispatcher](#delivery-guarantees) explains.
- **A database queue has limits.** Polling adds a small delay, and at very high volume the claim query and the cleanup need attention.
- **The Nightcrawler is not built.** It also runs on an interval, needs producers to store envelopes transactionally, and is not for time-critical messages.
- **Everything must be in the envelope.** The service looks nothing up, so the envelope carries every value it needs, and values can go stale while it waits.
- **Attachments are inline.** This demo puts them in the envelope as base64, which I recommend against.
- **Retries have no jitter,** and dead rows have no dashboard.
- **SMS, WhatsApp and push only log.** Email is the one channel wired to a real transport.

## Wrapping up

Everything in this article answers one question: **what happens when something fails halfway?** A notification is not something a request should do. It is something that has to *eventually happen*.

- **Publish one event** and move on, instead of calling providers inside the request.
- **Park what can never succeed**, and retry the rest.
- **Store the work** so that nothing depends on the broker, if your use case needs it.
- **Keep a second copy** with the producer, so an outage of the channel loses nothing.

Every piece is optional. Start simple, and add a piece when you meet the failure it protects against.

**What is established, and what is my choice.** Most of this is established practice: the [transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html), the [idempotent consumer](https://microservices.io/patterns/communication-style/idempotent-consumer.html), [competing consumers](https://learn.microsoft.com/en-us/azure/architecture/patterns/competing-consumers), [dead-letter queues](https://www.rabbitmq.com/docs/dlx), retries with backoff and [jitter](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/), the [circuit breaker](https://martinfowler.com/bliki/CircuitBreaker.html), and a table used as a queue with [`FOR UPDATE SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html). The shape of the envelope, the optional ingestion step and the Nightcrawler are my own choices. Treat them as a starting point, not as rules.

---

**The code.** It is illustrated with **NestJS** (TypeScript), and the same service is also written in **Go** from the same specification: [NestJS](nestjs) · [Go](go) · [Specification](spec)

**Open for discussion.** This is a starter template, not a finished product. I would like to hear **what we missed**, **what the system could benefit from**, and **how the template could be improved**, and contributions are welcome. [Open an issue or a pull request](https://github.com/karim549549/NOTIFICATION-MS/issues), or leave a comment on the article.
