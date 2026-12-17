import { z } from 'zod';

const booleanFromEnv = z
  .enum(['true', 'false'])
  .transform((value) => value === 'true');

const LEASE_MARGIN_MS = 30_000;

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

  REDIS_HOST: z.string().min(1),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_TLS: booleanFromEnv.default(false),

  RABBITMQ_URI: z
    .string()
    .regex(/^amqps?:\/\//, 'must start with amqp:// or amqps://'),
  RABBITMQ_IDENTITY_QUEUE: z.string().min(1).default('identity-queue'),
  RABBITMQ_PROFILE_QUEUE: z.string().min(1).default('profile-queue'),
  RABBITMQ_JOB_QUEUE: z.string().min(1).default('job-queue'),
  RABBITMQ_NOTIFICATION_QUEUE: z.string().min(1).default('notification-queue'),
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

  PLATFORM_RETENTION_DAYS: z.coerce.number().int().min(1).default(90),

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

  AWS_COGNITO_REGION: z.string().min(1),
  COGNITO_USER_POOL_ID: z.string().min(1),
  COGNITO_CLIENT_ID: z.string().optional(),

  AWS_SES_REGION: z.string().optional(),
  AWS_SES_ACCESS_KEY_ID: z.string().optional(),
  AWS_SES_SECRET_ACCESS_KEY: z.string().optional(),

  SENDGRID_API_KEY: z.string().optional(),
  SENDGRID_FROM_EMAIL: z.string().optional(),
  SENDGRID_MAX_ADDRESSES_PER_BATCH: z.coerce
    .number()
    .int()
    .min(1)
    .max(1000)
    .default(1000),
  SENDGRID_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(1000)
    .max(100_000)
    .default(60_000),
  SENDGRID_MAX_REQUEST_BYTES: z.coerce
    .number()
    .int()
    .min(1)
    .max(30 * 1024 * 1024)
    .default(30 * 1024 * 1024),

  UNIFONIC_API_URL: z.string().default('https://el.cloud.unifonic.com/rest'),
  UNIFONIC_CONVERSATIONS_API_URL: z
    .string()
    .default('https://apis.unifonic.com/v1'),
  UNIFONIC_APP_SID: z.string().optional(),
  UNIFONIC_SENDER_ID: z.string().default('Notify'),
  UNIFONIC_PUBLIC_KEY: z.string().optional(),
  UNIFONIC_SECRET_KEY: z.string().optional(),
  UNIFONIC_CORRECT_CODE: z.string().optional(),
  UNIFONIC_INCORRECT_CODE: z.string().optional(),
  UNIFONIC_EXPIRED_CODE: z.string().optional(),
  UNIFONIC_ALREADY_VERIFIED_CODE: z.string().optional(),
  UNIFONIC_SMS_ENABLED: booleanFromEnv.default(false),
  UNIFONIC_WHATSAPP_ENABLED: booleanFromEnv.default(false),

  SWAGGER_ENABLED: booleanFromEnv.default(true),
  API_KEY: z.string().optional(),

  CORS_ALLOWED_ORIGINS: z.string().default(''),
  ALLOW_UAT_TESTING: booleanFromEnv.default(false),

  SENTRY_DSN: z.string().optional(),
  SENTRY_ENVIRONMENT: z.string().optional(),
  SENTRY_RELEASE: z.string().optional(),
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).default(0.1),
});

export const envSchema = variablesSchema.refine(
  (env) =>
    env.DISPATCHER_LEASE_SECONDS * 1000 >=
    env.SENDGRID_TIMEOUT_MS + LEASE_MARGIN_MS,
  {
    path: ['DISPATCHER_LEASE_SECONDS'],
    message: `must exceed SENDGRID_TIMEOUT_MS by at least ${LEASE_MARGIN_MS / 1000} seconds`,
  },
);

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
