import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { DeliveryRetryPolicy } from './delivery-retry.policy';

describe('DeliveryRetryPolicy', () => {
  const settings: AppConfig['dispatcher'] = {
    enabled: true,
    concurrency: 2,
    batchSize: 10,
    pollIntervalMs: 1000,
    leaseSeconds: 120,
    recordSentAttempts: 3,
    retryMaxAttempts: 6,
    retryBaseDelayMs: 30000,
    retryMaxDelayMs: 120000,
  };
  const now = new Date('2026-12-13T10:00:00Z');
  let policy: DeliveryRetryPolicy;
  const create = (overrides: Partial<AppConfig['dispatcher']> = {}) => {
    policy = new DeliveryRetryPolicy(
      new ConfigService({ dispatcher: { ...settings, ...overrides } }),
    );
  };
  beforeEach(() => create());
  it.each([
    [1, false, 30000],
    [2, false, 60000],
    [3, false, 120000],
    [4, false, 120000],
    [5, false, 120000],
    [6, false, null],
    [7, false, null],
    [1, true, null],
    [6, true, null],
  ] as const)(
    'decides retry for attempt %i permanent=%s with delay %s',
    (attempts, permanent, wait) => {
      expect(policy.decide(attempts, permanent, now)).toEqual(
        wait === null
          ? { outcome: 'dead' }
          : { outcome: 'retry', nextAttemptAt: new Date(now.getTime() + wait) },
      );
      expect(now.toISOString()).toBe('2026-12-13T10:00:00.000Z');
    },
  );

  it('honors a single maximum attempt and caps below the base delay', () => {
    create({ retryMaxAttempts: 1 });
    expect(policy.decide(1, false, now)).toEqual({ outcome: 'dead' });
    create({ retryMaxDelayMs: 1000 });
    expect(policy.decide(1, false, now)).toEqual({
      outcome: 'retry',
      nextAttemptAt: new Date(now.getTime() + 1000),
    });
  });
});
