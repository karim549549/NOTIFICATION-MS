# Notification service

A notification microservice built to be **business-agnostic**: other services publish a message (an *envelope*) saying what happened and who to tell. This service validates it, stores it, retries failures and sends it through email, SMS, WhatsApp or push providers.

The same design is implemented in more than one language from one shared spec.

## Read the article

The design, the reasons behind it and the trade-offs are written up in full:

**[A notification service is not an SDK](https://dev.to/karimkhaled/a-notification-service-is-not-an-sdk-ic1)** on dev.to, also on [Medium](https://medium.com/@karimkhaled549/a-notification-service-is-not-an-sdk-c082ed4c5ba0).

It covers the envelope, the consumer and dead-letter queue, ingestion, the dispatcher, the Nightcrawler and the full system.

## What is in this repo

| Folder | What it is |
| --- | --- |
| [nestjs/](nestjs/) | The TypeScript (NestJS) implementation |
| [go/](go/) | The Go implementation |
| [spec/](spec/) | The shared contract: the [envelope schema](spec/envelope.schema.json) and the [notification catalogue](spec/notifications.json) |
| [conformance/](conformance/) | Planned tests that every implementation must pass |
| [docs/diagrams/](docs/diagrams/) | The diagrams used in the article |

## What it does

- Consumes envelopes from a message queue and validates them against the schema
- Stores each request and sends it in batches, with retries and a dead-letter queue
- Treats a repeated envelope as harmless (idempotent intake)
- Sends email for real; SMS, WhatsApp and push only log for now

Some parts described in the article, such as the Nightcrawler, are **not built** in this demo. The article says which.

## Run it

Each implementation has its own instructions:

- [NestJS](nestjs/README.md)
- [Go](go/README.md)

## Contributing

Questions, ideas and improvements are welcome. Open an [issue](https://github.com/karim549549/NOTIFICATION-MS/issues).
