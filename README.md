# NOTIFICATION-MS

A notification microservice built with NestJS and TypeScript.

## Features

- Event intake over RabbitMQ with delayed retries and a dead-letter queue
- Email delivery through SendGrid, batched and split automatically when the provider rejects a batch
- A Postgres-backed delivery queue with leases, exponential backoff and several parallel dispatcher loops
- In-app notifications with unread counts, read state and scheduled archiving
- Per-user notification preferences
- WhatsApp one-time password verification through Unifonic, with rate limiting
- Cognito JWT and API key authentication
- Health checks, OpenAPI documentation and Sentry error reporting

## Stack

Node.js 22, NestJS, TypeScript, PostgreSQL 15+ (TypeORM), Redis, RabbitMQ, Zod, Jest, Docker

## Getting started

```bash
npm install
cp .env.example .env
npm run start:dev
```

Fill in `.env` first, and run the database migrations before using the service. Set `DISPATCHER_ENABLED=true` to send queued deliveries.

The API documentation is served at `/api-doc`.

## Tests

```bash
npm test
```
