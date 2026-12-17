import { envSchema, parseEnv } from './env.schema';

describe('envSchema and parseEnv', () => {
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
  const defaults = {
    NODE_ENV: 'development',
    PORT: 3000,
    PG_PORT: 5432,
    PG_SSL: false,
    PG_POOL_MAX: 10,
    PG_STATEMENT_TIMEOUT_MS: 5000,
    REDIS_PORT: 6379,
    REDIS_TLS: false,
    RABBITMQ_IDENTITY_QUEUE: 'identity-queue',
    RABBITMQ_PROFILE_QUEUE: 'profile-queue',
    RABBITMQ_JOB_QUEUE: 'job-queue',
    RABBITMQ_NOTIFICATION_QUEUE: 'notification-queue',
    RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE: 'notification-envelope-queue',
    RABBITMQ_PREFETCH: 10,
    RABBITMQ_RETRY_DELAYS_MS: [30000, 300000, 1800000],
    PLATFORM_RETENTION_DAYS: 90,
    DISPATCHER_ENABLED: false,
    DISPATCHER_CONCURRENCY: 2,
    DISPATCHER_BATCH_SIZE: 10,
    DISPATCHER_POLL_INTERVAL_MS: 1000,
    DISPATCHER_LEASE_SECONDS: 120,
    DISPATCHER_RECORD_SENT_ATTEMPTS: 3,
    DISPATCHER_RETRY_MAX_ATTEMPTS: 6,
    DISPATCHER_RETRY_BASE_DELAY_MS: 30000,
    DISPATCHER_RETRY_MAX_DELAY_MS: 1800000,
    SENDGRID_MAX_ADDRESSES_PER_BATCH: 1000,
    SENDGRID_TIMEOUT_MS: 60000,
    SENDGRID_MAX_REQUEST_BYTES: 30 * 1024 * 1024,
    UNIFONIC_API_URL: 'https://el.cloud.unifonic.com/rest',
    UNIFONIC_CONVERSATIONS_API_URL: 'https://apis.unifonic.com/v1',
    UNIFONIC_SENDER_ID: 'Notify',
    UNIFONIC_SMS_ENABLED: false,
    UNIFONIC_WHATSAPP_ENABLED: false,
    SWAGGER_ENABLED: true,
    CORS_ALLOWED_ORIGINS: '',
    ALLOW_UAT_TESTING: false,
    SENTRY_TRACES_SAMPLE_RATE: 0.1,
  };

  it('applies every default and leaves optional credentials absent', () => {
    expect(parseEnv(required)).toEqual({ ...required, ...defaults });
    expect(envSchema.safeParse(required).success).toBe(true);
  });

  it.each(Object.keys(required))('requires nonempty %s', (key) => {
    for (const invalid of [undefined, '']) {
      expect(() => parseEnv({ ...required, [key]: invalid })).toThrow(
        new RegExp(`  ${key}:`),
      );
    }
  });

  it.each([
    ['1', [1]],
    ['30000,300000,1800000', [30000, 300000, 1800000]],
    [' 9, 7 ,9 ', [9, 7, 9]],
  ])('parses retry delays %s', (value, expected) => {
    expect(
      parseEnv({ ...required, RABBITMQ_RETRY_DELAYS_MS: value })
        .RABBITMQ_RETRY_DELAYS_MS,
    ).toEqual(expected);
  });
  it.each([
    '',
    ' ',
    '0',
    '-1',
    '1,0',
    '1,-2',
    '1.5',
    'NaN',
    'Infinity',
    ',1',
    '1,',
    '1,,2',
    '1e3',
    '0x10',
    '9007199254740992',
    100,
    null,
    [1, 2],
  ])('rejects invalid retry delays %j', (value) => {
    expect(() =>
      parseEnv({ ...required, RABBITMQ_RETRY_DELAYS_MS: value }),
    ).toThrow(/RABBITMQ_RETRY_DELAYS_MS/);
  });

  it.each(['development', 'test', 'production', 'PROD', 'UAT'])(
    'accepts NODE_ENV=%s',
    (value) => {
      expect(parseEnv({ ...required, NODE_ENV: value }).NODE_ENV).toBe(value);
    },
  );
  it.each(['staging', 'prod', '', 1])('rejects NODE_ENV=%j', (value) => {
    expect(() => parseEnv({ ...required, NODE_ENV: value })).toThrow(
      /NODE_ENV:/,
    );
  });

  const bounds: [string, number, number | undefined][] = [
    ['PORT', 1, undefined],
    ['PG_PORT', 1, undefined],
    ['PG_POOL_MAX', 1, undefined],
    ['PG_STATEMENT_TIMEOUT_MS', 1, undefined],
    ['REDIS_PORT', 1, undefined],
    ['RABBITMQ_PREFETCH', 1, undefined],
    ['PLATFORM_RETENTION_DAYS', 1, undefined],
    ['DISPATCHER_CONCURRENCY', 1, 32],
    ['DISPATCHER_BATCH_SIZE', 1, 500],
    ['DISPATCHER_POLL_INTERVAL_MS', 100, undefined],
    ['DISPATCHER_RECORD_SENT_ATTEMPTS', 1, 5],
    ['DISPATCHER_RETRY_MAX_ATTEMPTS', 1, undefined],
    ['DISPATCHER_RETRY_BASE_DELAY_MS', 1000, undefined],
    ['DISPATCHER_RETRY_MAX_DELAY_MS', 1000, undefined],
    ['SENDGRID_MAX_ADDRESSES_PER_BATCH', 1, 1000],
    ['SENDGRID_TIMEOUT_MS', 1000, 100000],
    ['SENDGRID_MAX_REQUEST_BYTES', 1, 30 * 1024 * 1024],
  ];
  it.each(bounds)(
    'validates integer bounds and string coercion for %s',
    (key, min, max) => {
      for (const value of [min, max ?? min + 10000]) {
        expect(
          parseEnv({
            ...required,
            DISPATCHER_LEASE_SECONDS: '150',
            [key]: String(value),
          }),
        ).toHaveProperty(key, value);
      }
      for (const value of [
        min - 1,
        min + 0.5,
        'NaN',
        'Infinity',
        '',
        ...(max === undefined ? [] : [max + 1]),
      ]) {
        expect(() => parseEnv({ ...required, [key]: value })).toThrow(
          new RegExp(`  ${key}:`),
        );
      }
    },
  );

  it.each([0, 0.25, 1])('accepts Sentry sample rate %s', (value) => {
    expect(
      parseEnv({ ...required, SENTRY_TRACES_SAMPLE_RATE: String(value) })
        .SENTRY_TRACES_SAMPLE_RATE,
    ).toBe(value);
  });
  it.each([-0.01, 1.01, 'NaN'])('rejects Sentry sample rate %s', (value) => {
    expect(() =>
      parseEnv({ ...required, SENTRY_TRACES_SAMPLE_RATE: value }),
    ).toThrow(/SENTRY_TRACES_SAMPLE_RATE:/);
  });

  it.each([
    'PG_SSL',
    'REDIS_TLS',
    'DISPATCHER_ENABLED',
    'UNIFONIC_SMS_ENABLED',
    'UNIFONIC_WHATSAPP_ENABLED',
    'SWAGGER_ENABLED',
    'ALLOW_UAT_TESTING',
  ])('parses only literal true/false strings for %s', (key) => {
    expect(parseEnv({ ...required, [key]: 'true' })).toHaveProperty(key, true);
    expect(parseEnv({ ...required, [key]: 'false' })).toHaveProperty(
      key,
      false,
    );
    for (const invalid of ['TRUE', '1', '', true, false, 0, 1])
      expect(() => parseEnv({ ...required, [key]: invalid })).toThrow(
        new RegExp(`${key}:`),
      );
  });

  it.each([
    'RABBITMQ_IDENTITY_QUEUE',
    'RABBITMQ_PROFILE_QUEUE',
    'RABBITMQ_JOB_QUEUE',
    'RABBITMQ_NOTIFICATION_QUEUE',
    'RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE',
  ])('requires a nonempty queue name for %s', (key) => {
    expect(() => parseEnv({ ...required, [key]: '' })).toThrow(
      new RegExp(`${key}:`),
    );
    expect(parseEnv({ ...required, [key]: 'custom-queue' })).toHaveProperty(
      key,
      'custom-queue',
    );
  });

  it.each(['amqp://localhost', 'amqps://rabbit.test/vhost'])(
    'accepts RabbitMQ URI %s',
    (uri) => {
      expect(parseEnv({ ...required, RABBITMQ_URI: uri }).RABBITMQ_URI).toBe(
        uri,
      );
    },
  );
  it.each(['http://rabbit.test', 'rabbit.test', 'AMQP://rabbit.test'])(
    'rejects RabbitMQ URI %s',
    (uri) => {
      expect(() => parseEnv({ ...required, RABBITMQ_URI: uri })).toThrow(
        /RABBITMQ_URI: must start with amqp:\/\/ or amqps:\/\//,
      );
    },
  );
  it('reports all environment problems in one startup error', () => {
    expect(() =>
      parseEnv({
        ...required,
        PG_HOST: '',
        REDIS_PORT: -1,
        RABBITMQ_URI: 'invalid',
      }),
    ).toThrow(
      /^Invalid environment configuration:\n  PG_HOST: .+\n  REDIS_PORT: .+\n  RABBITMQ_URI: .+$/,
    );
  });

  it.each([
    [90, 60000, true],
    [89, 60000, false],
    [31, 1000, true],
    [30, 1000, false],
    [130, 100000, true],
    [129, 100000, false],
    [9, 1000, false],
    [90.5, 60000, false],
    ['NaN', 1000, false],
  ])(
    'validates lease %s seconds with timeout %s ms',
    (lease, timeout, valid) => {
      const input = {
        ...required,
        DISPATCHER_LEASE_SECONDS: String(lease),
        SENDGRID_TIMEOUT_MS: String(timeout),
      };
      expect(envSchema.safeParse(input).success).toBe(valid);
      if (valid)
        expect(parseEnv(input).DISPATCHER_LEASE_SECONDS).toBe(Number(lease));
      else expect(() => parseEnv(input)).toThrow(/DISPATCHER_LEASE_SECONDS:/);
    },
  );

  it('explains the required lease safety margin', () => {
    expect(() =>
      parseEnv({ ...required, DISPATCHER_LEASE_SECONDS: '89' }),
    ).toThrow(
      'Invalid environment configuration:\n  DISPATCHER_LEASE_SECONDS: must exceed SENDGRID_TIMEOUT_MS by at least 30 seconds',
    );
  });
});
