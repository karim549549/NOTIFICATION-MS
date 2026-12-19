import configuration, { buildConfig } from './configuration';
import { parseEnv } from './env.schema';

describe('configuration', () => {
  const required = {
    PG_HOST: 'db.test',
    PG_USER: 'user',
    PG_PASSWORD: 'dummy-password',
    PG_DB: 'notifications',
    RABBITMQ_URI: 'amqp://rabbit.test',
  };
  it('maps every setting to its owned configuration section', () => {
    const env = parseEnv({
      ...required,
      NODE_ENV: 'UAT',
      PORT: '4000',
      PG_PORT: '5433',
      PG_SSL: 'true',
      PG_POOL_MAX: '12',
      PG_STATEMENT_TIMEOUT_MS: '7000',
      RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE: 'e',
      RABBITMQ_PREFETCH: '15',
      RABBITMQ_RETRY_DELAYS_MS: '100,200,300',
      DISPATCHER_ENABLED: 'true',
      DISPATCHER_CONCURRENCY: '4',
      DISPATCHER_BATCH_SIZE: '20',
      DISPATCHER_POLL_INTERVAL_MS: '500',
      DISPATCHER_LEASE_SECONDS: '60',
      DISPATCHER_RECORD_SENT_ATTEMPTS: '4',
      DISPATCHER_RETRY_MAX_ATTEMPTS: '7',
      DISPATCHER_RETRY_BASE_DELAY_MS: '10000',
      DISPATCHER_RETRY_MAX_DELAY_MS: '60000',
      MAIL_FROM: 'sender@example.test',
      SMTP_URL: 'smtp://mail.test:587',
      SENTRY_DSN: 'dummy-dsn',
      SENTRY_ENVIRONMENT: 'explicit-env',
      SENTRY_RELEASE: 'release',
      SENTRY_TRACES_SAMPLE_RATE: '0.75',
    });
    expect(buildConfig(env)).toEqual({
      nodeEnv: 'UAT',
      port: 4000,
      database: {
        host: 'db.test',
        port: 5433,
        username: 'user',
        password: 'dummy-password',
        name: 'notifications',
        ssl: true,
        poolMax: 12,
        statementTimeoutMs: 7000,
      },
      rabbitmq: {
        uri: 'amqp://rabbit.test',
        notificationEnvelopeQueue: 'e',
        prefetch: 15,
        retryDelaysMs: [100, 200, 300],
      },
      dispatcher: {
        enabled: true,
        concurrency: 4,
        batchSize: 20,
        pollIntervalMs: 500,
        leaseSeconds: 60,
        recordSentAttempts: 4,
        retryMaxAttempts: 7,
        retryBaseDelayMs: 10000,
        retryMaxDelayMs: 60000,
      },
      mail: { from: 'sender@example.test', smtpUrl: 'smtp://mail.test:587' },
      sentry: {
        dsn: 'dummy-dsn',
        environment: 'explicit-env',
        release: 'release',
        tracesSampleRate: 0.75,
      },
    });
  });

  it.each([undefined, '', 'custom'])(
    'uses the current Sentry environment fallback for %j',
    (environment) => {
      const config = buildConfig(
        parseEnv({
          ...required,
          NODE_ENV: 'test',
          SENTRY_ENVIRONMENT: environment,
        }),
      );
      expect(config.sentry.environment).toBe(environment ?? 'test');
    },
  );

  it('loads validated process environment without reading files', () => {
    const previous = process.env;
    process.env = { ...required, PORT: '4567' };
    try {
      expect(configuration()).toEqual(
        buildConfig(parseEnv({ ...required, PORT: '4567' })),
      );
      delete process.env.PG_HOST;
      expect(() => configuration()).toThrow(/PG_HOST:/);
    } finally {
      process.env = previous;
    }
  });
});
