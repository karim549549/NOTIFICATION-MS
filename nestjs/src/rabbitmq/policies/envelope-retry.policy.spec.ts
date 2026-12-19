import { ConfigService } from '@nestjs/config';
import { EnvelopeRetryPolicy } from './envelope-retry.policy';

describe('EnvelopeRetryPolicy', () => {
  const policy = new EnvelopeRetryPolicy(
    new ConfigService({
      rabbitmq: {
        retryDelaysMs: [30000, 300000, 1800000],
      },
    }),
  );
  it.each([
    [1, false, 30000],
    [2, false, 300000],
    [3, false, 1800000],
    [4, false, null],
    [5, false, null],
    [1, true, null],
    [4, true, null],
  ] as const)(
    'decides at attempt %i permanent=%s',
    (attempt, permanent, delay) => {
      expect(policy.decide(attempt, permanent)).toEqual(
        delay === null
          ? { outcome: 'dead' }
          : { outcome: 'retry', delayMs: delay },
      );
    },
  );
  it('uses configured delays in order, including repeated delays', () => {
    const custom = new EnvelopeRetryPolicy(
      new ConfigService({ rabbitmq: { retryDelaysMs: [9, 7, 9] } }),
    );
    expect(
      [1, 2, 3, 4].map((attempt) => custom.decide(attempt, false)),
    ).toEqual([
      { outcome: 'retry', delayMs: 9 },
      { outcome: 'retry', delayMs: 7 },
      { outcome: 'retry', delayMs: 9 },
      { outcome: 'dead' },
    ]);
  });
});
