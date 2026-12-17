import { inspect } from 'node:util';
jest.mock('@sentry/nestjs', () => ({
  SentryExceptionCaptured:
    () =>
    (_target: unknown, _property: string, descriptor: PropertyDescriptor) =>
      descriptor,
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
import { ConsoleLogger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { QueryFailedError } from 'typeorm';
import { SentryLogger } from './sentry-logger';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';
describe('SentryLogger', () => {
  beforeEach(() => {
    jest
      .spyOn(ConsoleLogger.prototype, 'error')
      .mockImplementation(() => undefined);
    jest
      .spyOn(ConsoleLogger.prototype, 'warn')
      .mockImplementation(() => undefined);
    jest
      .mocked(Sentry.captureException)
      .mockReset()
      .mockReturnValue('dummy-event');
    jest
      .mocked(Sentry.captureMessage)
      .mockReset()
      .mockReturnValue('dummy-event');
  });
  afterEach(() => jest.restoreAllMocks());
  it('captures the original error with plain structured context', () => {
    const error = new Error('offline');
    const extra = { batchId: 'id' };
    new SentryLogger().error('Delivery failed', error, extra, 'Dispatcher');
    expect(ConsoleLogger.prototype.error).toHaveBeenCalledWith(
      'Delivery failed',
      error,
      extra,
      'Dispatcher',
    );
    expect(Sentry.captureException).toHaveBeenCalledWith(error, { extra });
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });
  it.each(['stable message', 42, ['array'], null])(
    'captures non-error message %j',
    (message) => {
      new SentryLogger().error(
        message,
        new Date(0),
        ['ignored'],
        null,
        'Context',
      );
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        typeof message === 'string' ? message : inspect(message),
        { level: 'error', extra: undefined },
      );
    },
  );
  it('accepts null prototype context and an error as first argument', () => {
    const extra: Record<string, unknown> = Object.create(null) as Record<
      string,
      unknown
    >;
    extra.id = 'id';
    const error = new Error('failure');
    new SentryLogger().error(error, extra);
    expect(Sentry.captureException).toHaveBeenCalledWith(error, { extra });
  });
  it('prints filter errors without reporting them twice', () => {
    new SentryLogger().error(
      'Unhandled exception',
      'stack',
      AllExceptionsFilter.name,
    );
    expect(ConsoleLogger.prototype.error).toHaveBeenCalledWith(
      'Unhandled exception',
      'stack',
      AllExceptionsFilter.name,
    );
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
  it.each(['error', 'warn'] as const)(
    'strips query text, parameters and driver details from %s',
    (level) => {
      const driver = Object.assign(new Error('duplicate key'), {
        code: '23505',
        constraint: 'unique_id',
        detail: 'private-driver-value',
      });
      const error = new QueryFailedError(
        'SELECT private-query-value',
        ['private-parameter'],
        driver,
      );
      new SentryLogger()[level]('Query failed', error, { operation: 'insert' });
      const printed = (ConsoleLogger.prototype[level] as jest.Mock).mock
        .calls[0] as unknown[];
      const safe = printed[1] as Error & { code: string; constraint: string };
      expect(safe).not.toBe(error);
      expect(safe.message).toBe(
        'Query failed (code 23505, constraint unique_id)',
      );
      expect(safe.code).toBe('23505');
      expect(safe.constraint).toBe('unique_id');
      const serialised = JSON.stringify(printed);
      for (const privateValue of [
        'private-query-value',
        'private-parameter',
        'private-driver-value',
      ])
        expect(serialised).not.toContain(privateValue);
      if (level === 'error')
        expect(Sentry.captureException).toHaveBeenCalledWith(safe, {
          extra: { operation: 'insert' },
        });
      else expect(Sentry.captureException).not.toHaveBeenCalled();
    },
  );
  it.each(['console-error', 'console-warn', 'sentry'] as const)(
    'redacts database values embedded in the driver message and stack at %s',
    (sink) => {
      const error = new QueryFailedError(
        'INSERT INTO users VALUES ($1)',
        ['private@example.invalid'],
        new Error('duplicate value private@example.invalid'),
      );
      const logger = new SentryLogger();
      if (sink === 'console-warn') logger.warn('Query failed', error);
      else logger.error('Query failed', error);
      const sent =
        sink === 'sentry'
          ? (jest.mocked(Sentry.captureException).mock.calls[0][0] as Error)
          : ((sink === 'console-warn'
              ? jest.mocked(ConsoleLogger.prototype.warn)
              : jest.mocked(ConsoleLogger.prototype.error)
            ).mock.calls[0][1] as Error);
      expect(sent.message + sent.stack).not.toContain(
        'private@example.invalid',
      );
    },
  );
});
