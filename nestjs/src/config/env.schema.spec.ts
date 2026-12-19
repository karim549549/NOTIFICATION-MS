import { envSchema, parseEnv } from './env.schema';

describe('envSchema and parseEnv', () => {
  const required = {
    PG_HOST: 'db.test',
    PG_USER: 'user',
    PG_PASSWORD: 'dummy-password',
    PG_DB: 'notifications',
    RABBITMQ_URI: 'amqp://rabbit.test',
  };
  const defaults = {
    NODE_ENV: 'development',
    PORT: 3000,
    PG_PORT: 5432,
    PG_SSL: false,
    PG_POOL_MAX: 10,
    PG_STATEMENT_TIMEOUT_MS: 5000,
    RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE: 'notification-envelope-queue',
    RABBITMQ_PREFETCH: 10,
    RABBITMQ_RETRY_DELAYS_MS: [30000, 300000, 1800000],
    DISPATCHER_ENABLED: false,
    DISPATCHER_CONCURRENCY: 2,
    DISPATCHER_BATCH_SIZE: 10,
    DISPATCHER_POLL_INTERVAL_MS: 1000,
    DISPATCHER_LEASE_SECONDS: 120,
    DISPATCHER_RECORD_SENT_ATTEMPTS: 3,
    DISPATCHER_RETRY_MAX_ATTEMPTS: 6,
    DISPATCHER_RETRY_BASE_DELAY_MS: 30000,
    DISPATCHER_RETRY_MAX_DELAY_MS: 1800000,
    MAIL_FROM: 'Notifications <no-reply@example.com>',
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
    ['RABBITMQ_PREFETCH', 1, undefined],
    ['DISPATCHER_CONCURRENCY', 1, 32],
    ['DISPATCHER_BATCH_SIZE', 1, 500],
    ['DISPATCHER_POLL_INTERVAL_MS', 100, undefined],
    ['DISPATCHER_RECORD_SENT_ATTEMPTS', 1, 5],
    ['DISPATCHER_RETRY_MAX_ATTEMPTS', 1, undefined],
    ['DISPATCHER_RETRY_BASE_DELAY_MS', 1000, undefined],
    ['DISPATCHER_RETRY_MAX_DELAY_MS', 1000, undefined],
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

  it.each(['PG_SSL', 'DISPATCHER_ENABLED'])(
    'parses only literal true/false strings for %s',
    (key) => {
      expect(parseEnv({ ...required, [key]: 'true' })).toHaveProperty(
        key,
        true,
      );
      expect(parseEnv({ ...required, [key]: 'false' })).toHaveProperty(
        key,
        false,
      );
      for (const invalid of ['TRUE', '1', '', true, false, 0, 1])
        expect(() => parseEnv({ ...required, [key]: invalid })).toThrow(
          new RegExp(`${key}:`),
        );
    },
  );

  it.each(['RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE'])(
    'requires a nonempty queue name for %s',
    (key) => {
      expect(() => parseEnv({ ...required, [key]: '' })).toThrow(
        new RegExp(`${key}:`),
      );
      expect(parseEnv({ ...required, [key]: 'custom-queue' })).toHaveProperty(
        key,
        'custom-queue',
      );
    },
  );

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
        RABBITMQ_URI: 'invalid',
      }),
    ).toThrow(
      /^Invalid environment configuration:\n  PG_HOST: .+\n  RABBITMQ_URI: .+$/,
    );
  });
});
