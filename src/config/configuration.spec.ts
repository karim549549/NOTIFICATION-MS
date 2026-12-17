import configuration, { buildConfig } from './configuration';
import { parseEnv } from './env.schema';

describe('configuration', () => {
  const required = {
    PG_HOST: 'db.test',
    PG_USER: 'user',
    PG_PASSWORD: 'dummy-password',
    PG_DB: 'notifications',
    REDIS_HOST: 'redis.test',
    RABBITMQ_URI: 'amqp://rabbit.test',
    AWS_COGNITO_REGION: 'region',
    COGNITO_USER_POOL_ID: 'pool',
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
      REDIS_PORT: '6380',
      REDIS_PASSWORD: 'redis-secret',
      REDIS_TLS: 'true',
      RABBITMQ_IDENTITY_QUEUE: 'i',
      RABBITMQ_PROFILE_QUEUE: 'p',
      RABBITMQ_JOB_QUEUE: 'j',
      RABBITMQ_NOTIFICATION_QUEUE: 'n',
      RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE: 'e',
      RABBITMQ_PREFETCH: '15',
      RABBITMQ_RETRY_DELAYS_MS: '100,200,300',
      PLATFORM_RETENTION_DAYS: '30',
      DISPATCHER_ENABLED: 'true',
      DISPATCHER_CONCURRENCY: '4',
      DISPATCHER_BATCH_SIZE: '20',
      DISPATCHER_POLL_INTERVAL_MS: '500',
      DISPATCHER_LEASE_SECONDS: '60',
      DISPATCHER_RECORD_SENT_ATTEMPTS: '4',
      DISPATCHER_RETRY_MAX_ATTEMPTS: '7',
      DISPATCHER_RETRY_BASE_DELAY_MS: '10000',
      DISPATCHER_RETRY_MAX_DELAY_MS: '60000',
      COGNITO_CLIENT_ID: 'client',
      AWS_SES_REGION: 'ses-region',
      AWS_SES_ACCESS_KEY_ID: 'access',
      AWS_SES_SECRET_ACCESS_KEY: 'secret',
      SENDGRID_API_KEY: 'sendgrid-secret',
      SENDGRID_FROM_EMAIL: 'sender@example.test',
      SENDGRID_MAX_ADDRESSES_PER_BATCH: '50',
      SENDGRID_TIMEOUT_MS: '15000',
      SENDGRID_MAX_REQUEST_BYTES: '20000',
      UNIFONIC_API_URL: 'https://sms.test',
      UNIFONIC_CONVERSATIONS_API_URL: 'https://whatsapp.test',
      UNIFONIC_APP_SID: 'sid',
      UNIFONIC_SENDER_ID: 'sender',
      UNIFONIC_PUBLIC_KEY: 'public',
      UNIFONIC_SECRET_KEY: 'private',
      UNIFONIC_CORRECT_CODE: 'correct',
      UNIFONIC_INCORRECT_CODE: 'incorrect',
      UNIFONIC_EXPIRED_CODE: 'expired',
      UNIFONIC_ALREADY_VERIFIED_CODE: 'verified',
      UNIFONIC_SMS_ENABLED: 'true',
      UNIFONIC_WHATSAPP_ENABLED: 'true',
      API_KEY: 'shared-key',
      SWAGGER_ENABLED: 'false',
      CORS_ALLOWED_ORIGINS: ' https://one.test, ,https://two.test, ',
      ALLOW_UAT_TESTING: 'true',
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
      redis: {
        host: 'redis.test',
        port: 6380,
        password: 'redis-secret',
        tls: true,
      },
      rabbitmq: {
        uri: 'amqp://rabbit.test',
        identityQueue: 'i',
        profileQueue: 'p',
        jobQueue: 'j',
        notificationQueue: 'n',
        notificationEnvelopeQueue: 'e',
        prefetch: 15,
        retryDelaysMs: [100, 200, 300],
      },
      platform: { retentionDays: 30 },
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
      cognito: { region: 'region', userPoolId: 'pool', clientId: 'client' },
      ses: {
        region: 'ses-region',
        accessKeyId: 'access',
        secretAccessKey: 'secret',
      },
      sendgrid: {
        apiKey: 'sendgrid-secret',
        fromEmail: 'sender@example.test',
        maxAddressesPerBatch: 50,
        timeoutMs: 15000,
        maxRequestBytes: 20000,
      },
      unifonic: {
        apiUrl: 'https://sms.test',
        conversationsApiUrl: 'https://whatsapp.test',
        appSid: 'sid',
        senderId: 'sender',
        publicKey: 'public',
        secretKey: 'private',
        correctCode: 'correct',
        incorrectCode: 'incorrect',
        expiredCode: 'expired',
        alreadyVerifiedCode: 'verified',
        smsEnabled: true,
        whatsappEnabled: true,
      },
      apiKey: 'shared-key',
      swaggerEnabled: false,
      corsAllowedOrigins: ['https://one.test', 'https://two.test'],
      allowUatTesting: true,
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
      expect(config.corsAllowedOrigins).toEqual([]);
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
