import { Env, parseEnv } from './env.schema';

export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  port: number;
  database: {
    host: string;
    port: number;
    username: string;
    password: string;
    name: string;
    ssl: boolean;
    poolMax: number;
    statementTimeoutMs: number;
  };
  rabbitmq: {
    uri: string;
    notificationEnvelopeQueue: string;
    prefetch: number;
    retryDelaysMs: number[];
  };
  dispatcher: {
    enabled: boolean;
    concurrency: number;
    batchSize: number;
    pollIntervalMs: number;
    leaseSeconds: number;
    recordSentAttempts: number;
    retryMaxAttempts: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
  };
  mail: {
    from: string;
    smtpUrl?: string;
  };
  sentry: {
    dsn?: string;
    environment: string;
    release?: string;
    tracesSampleRate: number;
  };
}

export function buildConfig(env: Env): AppConfig {
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    database: {
      host: env.PG_HOST,
      port: env.PG_PORT,
      username: env.PG_USER,
      password: env.PG_PASSWORD,
      name: env.PG_DB,
      ssl: env.PG_SSL,
      poolMax: env.PG_POOL_MAX,
      statementTimeoutMs: env.PG_STATEMENT_TIMEOUT_MS,
    },
    rabbitmq: {
      uri: env.RABBITMQ_URI,
      notificationEnvelopeQueue: env.RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE,
      prefetch: env.RABBITMQ_PREFETCH,
      retryDelaysMs: env.RABBITMQ_RETRY_DELAYS_MS,
    },
    dispatcher: {
      enabled: env.DISPATCHER_ENABLED,
      concurrency: env.DISPATCHER_CONCURRENCY,
      batchSize: env.DISPATCHER_BATCH_SIZE,
      pollIntervalMs: env.DISPATCHER_POLL_INTERVAL_MS,
      leaseSeconds: env.DISPATCHER_LEASE_SECONDS,
      recordSentAttempts: env.DISPATCHER_RECORD_SENT_ATTEMPTS,
      retryMaxAttempts: env.DISPATCHER_RETRY_MAX_ATTEMPTS,
      retryBaseDelayMs: env.DISPATCHER_RETRY_BASE_DELAY_MS,
      retryMaxDelayMs: env.DISPATCHER_RETRY_MAX_DELAY_MS,
    },
    mail: {
      from: env.MAIL_FROM,
      smtpUrl: env.SMTP_URL || undefined,
    },
    sentry: {
      dsn: env.SENTRY_DSN,
      environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
      release: env.SENTRY_RELEASE,
      tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    },
  };
}

const configuration = (): AppConfig => buildConfig(parseEnv(process.env));
export default configuration;
