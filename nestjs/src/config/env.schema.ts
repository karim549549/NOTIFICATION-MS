import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const variablesSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production', 'PROD', 'UAT'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),

  PG_HOST: z.string().min(1),
  PG_PORT: z.coerce.number().int().positive().default(5432),
  PG_USER: z.string().min(1),
  PG_PASSWORD: z.string().min(1),
  PG_DB: z.string().min(1),
  PG_SSL: booleanFromEnv.default(false),
  PG_POOL_MAX: z.coerce.number().int().positive().default(10),
  PG_STATEMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(5000),

  RABBITMQ_URI: z
    .string()
    .regex(/^amqps?:\/\//, 'must start with amqp:// or amqps://'),
  RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE: z
    .string()
    .min(1)
    .default('notification-envelope-queue'),
  RABBITMQ_PREFETCH: z.coerce.number().int().positive().default(10),
  RABBITMQ_RETRY_DELAYS_MS: z
    .string()
    .regex(
      /^\s*\d+\s*(,\s*\d+\s*)*$/,
      'must be comma-separated positive integers',
    )
    .transform((value) => value.split(',').map(Number))
    .pipe(z.array(z.number().int().positive()).min(1))
    .default([30_000, 300_000, 1_800_000]),

  DISPATCHER_ENABLED: booleanFromEnv.default(false),
  DISPATCHER_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  DISPATCHER_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(10),
  DISPATCHER_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  DISPATCHER_LEASE_SECONDS: z.coerce.number().int().min(10).default(120),
  DISPATCHER_RECORD_SENT_ATTEMPTS: z.coerce
    .number()
    .int()
    .min(1)
    .max(5)
    .default(3),
  DISPATCHER_RETRY_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(6),
  DISPATCHER_RETRY_BASE_DELAY_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(30_000),
  DISPATCHER_RETRY_MAX_DELAY_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .default(1_800_000),

  MAIL_FROM: z.string().default('Notifications <no-reply@example.com>'),
  SMTP_URL: z.string().optional(),

  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  SENTRY_RELEASE: z.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
});

export const envSchema = variablesSchema;

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
