# Specification

What every implementation must do, in any language. The reasons are in the [main README](../README.md).

- [envelope.schema.json](envelope.schema.json): the shape of a message
- [notifications.json](notifications.json): the sample notifications

## Queues

`<queue>` is `notification-envelope-queue`. All queues are durable and use the default exchange.

| Queue | Arguments |
|---|---|
| `<queue>` | none |
| `<queue>.retry.<ms>`, one per delay (30000, 300000, 1800000) | `x-message-ttl`: the delay, `x-dead-letter-exchange`: empty, `x-dead-letter-routing-key`: `<queue>` |
| `<queue>-dlq` | none |

## Intake

1. Reject a message, permanently, if it is not valid JSON, does not match the schema, names an unknown key, audience or channel, or carries more than 20 MiB of attachments for one audience.
2. Store one request per audience and its batches for every channel in a single transaction.
3. `(messageId, audience)` is unique. A repeated message is skipped and acknowledged.
4. Within a channel, send once per address. Email addresses are compared in lower case.

## Failed intake

- The `x-attempt` header carries the attempt number, starting at 1.
- A temporary failure goes to the next retry queue with `x-attempt` increased by one.
- A permanent failure, or one with no delays left, goes to `<queue>-dlq`.
- Publish the copy and wait for the broker's confirmation before acknowledging the original. If publishing fails, requeue the original.
- Database error classes 22 and 23 are permanent.

## Delivery

- A batch is `pending`, `sending`, `sent`, `dead` or `sandboxed`.
- Claim due work in priority order, then by scheduled time, with `FOR UPDATE SKIP LOCKED`.
- A claim is a lease (120 seconds). An expired lease can be claimed again.
- A temporary send failure is retried after 30 seconds, doubling up to 30 minutes, for 6 attempts in total.
- A permanent failure, or the last attempt, marks the batch `dead`.
- Only a `sending` batch can be marked `sent` or failed.
- Sandbox messages are stored as `sandboxed` and never sent.
- Email is sent one recipient at a time.

## HTTP

- `GET /health`: the process is running.
- `GET /health/ready`: the database answers, otherwise status 503.

Each implementation owns its database and migrations. Run them against separate databases and queues, or one at a time.
