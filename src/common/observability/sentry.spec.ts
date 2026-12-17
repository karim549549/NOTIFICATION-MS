jest.mock('@sentry/nestjs', () => ({ init: jest.fn() }));
import * as Sentry from '@sentry/nestjs';
import { initSentry } from './sentry';

describe('Sentry bootstrap', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = {
      NODE_ENV: 'test',
      PG_HOST: 'localhost',
      PG_USER: 'dummy',
      PG_PASSWORD: 'dummy',
      PG_DB: 'dummy',
      REDIS_HOST: 'localhost',
      RABBITMQ_URI: 'amqp://localhost',
      AWS_COGNITO_REGION: 'dummy',
      COGNITO_USER_POOL_ID: 'dummy',
    };
    jest.mocked(Sentry.init).mockReset();
  });
  afterEach(() => {
    process.env = original;
    jest.restoreAllMocks();
  });
  it('stays disabled without a DSN', () => {
    initSentry();
    expect(Sentry.init).not.toHaveBeenCalled();
  });
  it.each([undefined, 'staging'])(
    'initialises with environment override %s',
    (environment) => {
      Object.assign(process.env, {
        SENTRY_DSN: 'https://dummy@example.invalid/1',
        SENTRY_RELEASE: 'dummy-release',
        SENTRY_TRACES_SAMPLE_RATE: '0.2',
      });
      if (environment) process.env.SENTRY_ENVIRONMENT = environment;
      initSentry();
      expect(Sentry.init).toHaveBeenCalledWith({
        dsn: 'https://dummy@example.invalid/1',
        environment: environment ?? 'test',
        release: 'dummy-release',
        tracesSampleRate: 0.2,
      });
    },
  );
});
