# NestJS implementation

The design and the reasons for it are in the [main README](../README.md). This page shows how it is written in NestJS.

## Run

Requires Node.js 22. Start the services from the repository root with `docker compose up -d`, then in this folder:

```bash
npm install
cp .env.example .env
npm run build
npm run migration:run
npm run start:dev
```

Set `DISPATCHER_ENABLED=true` to send queued notifications. Without `SMTP_URL`, emails are only logged.

## Tests

```bash
npm test
```

They need no running services: the database tests use PGlite.

## Choices

| Technology | Why |
|---|---|
| TypeScript | Message contracts are checked at compile time on both sides |
| NestJS | Modules and dependency injection give clear boundaries and easy test doubles |
| Drizzle | Typed queries close to SQL, and generated SQL migrations |
| `@nestjs/mail` | Typed mail classes and swappable transports |
| Handlebars | Readable, escaped, localized templates |
| Zod | One schema gives runtime validation and types for messages and configuration |
| Jest with PGlite | Database tests run against real Postgres behaviour without a server |

## Schema in TypeScript with Drizzle

A table is a plain object, and the row types come from it:

```ts
(table) => [
  index('idx_outbound_batch_due')
    .on(table.priority.desc(), table.nextAttemptAt)
    .where(sql`${table.status} = 'pending'`),
],
```

```ts
export type OutboundBatch = typeof outboundBatches.$inferSelect;
```

**Why Drizzle:** the queries that matter here need `SKIP LOCKED`, `ON CONFLICT` and partial indexes. Drizzle expresses all three with types, so the claim query is not a string that can drift from the schema. `drizzle-kit` generates the SQL migrations in [`drizzle/`](drizzle), which are committed and reviewed like code.

**Trade-off:** this uses Drizzle 1.0, which is still a release candidate.

After changing a `*.table.ts` file, run `npm run migration:generate`.

Sentry is initialised in `instrument.ts`, imported first in `main.ts`, so it can instrument modules as they load.

## Known limitation

The health endpoints open only after RabbitMQ is connected. While the broker is unreachable at startup, they do not answer.

## Code behind the decisions

### Notification definitions as a shared contract

```ts
export const paymentFailed = defineNotification({
  key: 'payment_failed',
  data: shape<{ orderNumber: string; reason: string; retryLink: string }>(),
  settings: { priority: 800 },
  audiences: {
    [Audience.Customer]: {
      channels: [Channel.Email, Channel.Sms, Channel.Push],
    },
    [Audience.Admin]: {
      channels: [Channel.Email],
    },
  },
});
```

### The queues, and why there are several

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

### Publish first, acknowledge second

```ts
await new Promise<void>((resolve, reject) => {
  channel.sendToQueue(destination, message.content, options, (publishError) => {
    /* resolve or reject on the broker's confirmation */
  });
});
channel.ack(message);
```

### Idempotent intake

```ts
const rows = await tx
  .insert(notificationRequests)
  .values(input)
  .onConflictDoNothing()
  .returning({ id: notificationRequests.id });

return rows[0]?.id ?? null;
```

### Everything from one message in one transaction

```ts
await this.transactionManager.run((tx) =>
  Promise.all(
    Object.values(Audience).map((audience) =>
      this.storeAudience(tx, envelope, audience),
    ),
  ),
);
```

### PostgreSQL as the delivery queue

```ts
const due = this.db.$with('due').as(
  this.db
    .select({ id: outboundBatches.id })
    .from(outboundBatches)
    .where(/* this channel, and pending and due, or a lease that expired */)
    .orderBy(
      desc(outboundBatches.priority),
      asc(outboundBatches.nextAttemptAt),
    )
    .limit(limit)
    .for('update', { skipLocked: true }),
);

const claimed = await this.db
  .with(due)
  .update(outboundBatches)
  .set({
    status: DeliveryStatus.Sending,
    attempts: sql`${outboundBatches.attempts} + 1`,
    lockedUntil: sql`now() + make_interval(secs => ${leaseSeconds})`,
  })
  .from(due)
  .where(eq(outboundBatches.id, due.id))
  .returning({ id: outboundBatches.id });
```

### Errors are classified, not just retried

```ts
if (permanent || attempts >= retryMaxAttempts) return { outcome: 'dead' };

const delay = Math.min(
  retryBaseDelayMs * 2 ** (attempts - 1),
  retryMaxDelayMs,
);
```

### One interface per channel

```ts
export abstract class ChannelTransport {
  abstract readonly maxRecipientsPerBatch: number;

  abstract send(message: OutboundMessage): Promise<SendResult>;
}

export abstract class EmailTransport extends ChannelTransport {}
export abstract class SmsTransport extends ChannelTransport {}
export abstract class WhatsappTransport extends ChannelTransport {}
export abstract class PushTransport extends ChannelTransport {}
```

```ts
{ provide: SmsTransport, useClass: LoggingTransport },
```

### Emails as classes

```ts
@Injectable()
export class OrderConfirmedMail implements Mailable<Data> {
  render(data: Data, { locale }: MailRenderContext): MailTemplateContent {
    return {
      subject:
        locale === 'ar'
          ? `تم تأكيد الطلب ${data.orderNumber}`
          : `Order ${data.orderNumber} confirmed`,
      template: 'order-confirmed',
      context: data,
    };
  }
}
```

### Logging

```ts
this.logger.error('Delivery batch is dead', error, {
  batchId: batch.id,
  requestId: batch.requestId,
  attempts: batch.attempts,
  reason,
});
```

```ts
const safe = new Error(
  `Query failed (code ${code ?? 'unknown'}, constraint ${constraint ?? 'none'})`,
);
```
