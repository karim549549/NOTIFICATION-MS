import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { setTimeout as delay } from 'node:timers/promises';
import { AppConfig } from '../config/configuration';
import { DeliveryService } from '../delivery/delivery.service';
import { OutboundBatch } from '../delivery/entities/outbound-batch.entity';
import { DeliveryStatus } from '../delivery/enums/delivery-status.enum';
import { BatchRejectedException } from '../delivery/exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../delivery/exceptions/permanent-delivery.exception';
import { DispatcherService } from './dispatcher.service';
import { DeliveryRetryPolicy } from './policies/delivery-retry.policy';

jest.mock('node:timers/promises', () => ({
  setTimeout: jest.fn().mockResolvedValue(undefined),
}));

describe('DispatcherService', () => {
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
  const batch = (id = 'batch', count = 1, attempts = 1): OutboundBatch =>
    Object.assign(new OutboundBatch(), {
      id,
      requestId: `request-${id}`,
      attempts,
      recipients: Array.from({ length: count }, (_, index) => ({
        address: `${index}@example.test`,
      })),
    });
  let delivery: jest.Mocked<
    Pick<
      DeliveryService,
      'dequeue' | 'send' | 'markSent' | 'recordFailure' | 'split'
    >
  >;
  let service: DispatcherService;
  let policy: DeliveryRetryPolicy;
  let logError: jest.SpyInstance;
  const create = (overrides: Partial<AppConfig['dispatcher']> = {}) => {
    const config = new ConfigService({
      dispatcher: { ...settings, ...overrides },
    });
    policy = new DeliveryRetryPolicy(config);
    return new DispatcherService(
      config,
      delivery as unknown as DeliveryService,
      policy,
    );
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    jest.mocked(delay).mockClear();
    delivery = {
      dequeue: jest.fn().mockResolvedValue([]),
      send: jest.fn().mockResolvedValue({ providerMessageId: 'provider' }),
      markSent: jest.fn().mockResolvedValue(true),
      recordFailure: jest.fn().mockResolvedValue(true),
      split: jest.fn().mockResolvedValue(undefined),
    };
    service = create();
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('returns zero for an empty round and passes the configured dequeue settings', async () => {
    await expect(service.processBatch()).resolves.toBe(0);
    expect(delivery.dequeue).toHaveBeenCalledWith(10, 120);
    expect(delivery.send).not.toHaveBeenCalled();
  });

  it('propagates dequeue failure without attempting a send', async () => {
    const error = new Error('database offline');
    delivery.dequeue.mockRejectedValue(error);
    await expect(service.processBatch()).rejects.toBe(error);
    expect(delivery.send).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'records accepted email once even when markSent returns %s',
    async (changed) => {
      const queued = batch();
      delivery.dequeue.mockResolvedValue([queued]);
      delivery.markSent.mockResolvedValue(changed);
      await expect(service.processBatch()).resolves.toBe(1);
      expect(delivery.send).toHaveBeenCalledWith(queued);
      expect(delivery.markSent).toHaveBeenCalledTimes(1);
      expect(delivery.markSent).toHaveBeenCalledWith('batch', 'provider', now);
      expect(delivery.recordFailure).not.toHaveBeenCalled();
      expect(delivery.split).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it.each([1, 2])(
    'retries recording success after %i database failures without resending',
    async (failures) => {
      delivery.dequeue.mockResolvedValue([batch()]);
      for (let index = 0; index < failures; index++)
        delivery.markSent.mockRejectedValueOnce(new Error('database hiccup'));
      await expect(service.processBatch()).resolves.toBe(1);
      expect(delivery.send).toHaveBeenCalledTimes(1);
      expect(delivery.markSent).toHaveBeenCalledTimes(failures + 1);
      for (const call of delivery.markSent.mock.calls)
        expect(call).toEqual(['batch', 'provider', now]);
      expect(jest.mocked(delay).mock.calls).toEqual(
        Array.from({ length: failures }, (_, index) => [1000 * (index + 1)]),
      );
      expect(delivery.recordFailure).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    },
  );

  it.each([1, 3, 5])(
    'stops recording after %i failures and leaves the send leased',
    async (attempts) => {
      service = create({ recordSentAttempts: attempts });
      const error = new Error('database offline');
      delivery.dequeue.mockResolvedValue([batch()]);
      delivery.markSent.mockRejectedValue(error);
      await expect(service.processBatch()).resolves.toBe(1);
      expect(delivery.markSent).toHaveBeenCalledTimes(attempts);
      expect(delivery.send).toHaveBeenCalledTimes(1);
      expect(jest.mocked(delay).mock.calls).toEqual(
        Array.from({ length: attempts - 1 }, (_, index) => [
          1000 * (index + 1),
        ]),
      );
      expect(delivery.recordFailure).not.toHaveBeenCalled();
      expect(logError).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(
        'Sent batch could not be recorded',
        error,
        {
          batchId: 'batch',
          requestId: 'request-batch',
          providerMessageId: 'provider',
        },
      );
    },
  );

  it.each([2, 3, 1000])(
    'splits a rejected batch of %i recipients without spending retry attempts',
    async (count) => {
      const queued = batch('batch', count, 99);
      delivery.dequeue.mockResolvedValue([queued]);
      delivery.send.mockRejectedValue(
        new BatchRejectedException('bad payload'),
      );
      const decide = jest.spyOn(policy, 'decide');
      await expect(service.processBatch()).resolves.toBe(1);
      expect(delivery.split).toHaveBeenCalledWith(queued, 'bad payload');
      expect(decide).not.toHaveBeenCalled();
      expect(delivery.recordFailure).not.toHaveBeenCalled();
      expect(delivery.markSent).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      error: new BatchRejectedException('bad address'),
      attempts: 1,
      status: DeliveryStatus.Dead,
      reason: 'bad address',
      permanent: true,
    },
    {
      error: new PermanentDeliveryException('credentials'),
      attempts: 1,
      status: DeliveryStatus.Dead,
      reason: 'credentials',
      permanent: true,
    },
    {
      error: new Error('timeout'),
      attempts: 1,
      status: DeliveryStatus.Pending,
      reason: 'timeout',
      permanent: false,
    },
    {
      error: new Error('timeout'),
      attempts: 6,
      status: DeliveryStatus.Dead,
      reason: 'timeout',
      permanent: false,
    },
    {
      error: 'offline',
      attempts: 2,
      status: DeliveryStatus.Pending,
      reason: 'offline',
      permanent: false,
    },
    {
      error: null,
      attempts: 6,
      status: DeliveryStatus.Dead,
      reason: 'null',
      permanent: false,
    },
  ])(
    'records $status for $reason at attempt $attempts',
    async ({ error, attempts, status, reason, permanent }) => {
      delivery.dequeue.mockResolvedValue([batch('batch', 1, attempts)]);
      delivery.send.mockRejectedValue(error);
      const decide = jest.spyOn(policy, 'decide');
      await expect(service.processBatch()).resolves.toBe(1);
      expect(decide).toHaveBeenCalledWith(attempts, permanent, now);
      expect(delivery.recordFailure).toHaveBeenCalledWith('batch', {
        status,
        nextAttemptAt:
          status === DeliveryStatus.Pending
            ? new Date(now.getTime() + 30000 * 2 ** (attempts - 1))
            : now,
        lastError: reason,
      });
      expect(delivery.markSent).not.toHaveBeenCalled();
      expect(delivery.split).not.toHaveBeenCalled();
      if (status === DeliveryStatus.Dead)
        expect(logError).toHaveBeenCalledWith('Delivery batch is dead', error, {
          batchId: 'batch',
          requestId: 'request-batch',
          attempts,
          reason,
        });
      else expect(logError).not.toHaveBeenCalled();
    },
  );

  it('starts every send concurrently and isolates an ordinary send failure', async () => {
    let finish: (result: { providerMessageId: string }) => void = () => {
      throw new Error('not started');
    };
    const waiting = new Promise<{ providerMessageId: string }>((resolve) => {
      finish = resolve;
    });
    const first = batch('first');
    const second = batch('second');
    delivery.dequeue.mockResolvedValue([first, second]);
    delivery.send
      .mockReturnValueOnce(waiting)
      .mockRejectedValueOnce(new Error('temporary'));
    const result = service.processBatch();
    await Promise.resolve();
    expect(delivery.send.mock.calls).toEqual([[first], [second]]);
    finish({ providerMessageId: 'first-provider' });
    await expect(result).resolves.toBe(2);
    expect(delivery.markSent).toHaveBeenCalledWith(
      'first',
      'first-provider',
      now,
    );
    expect(delivery.recordFailure).toHaveBeenCalledWith('second', {
      status: DeliveryStatus.Pending,
      nextAttemptAt: new Date(now.getTime() + 30000),
      lastError: 'temporary',
    });
  });

  it.each(['split', 'recordFailure'] as const)(
    'isolates a %s persistence failure within its batch',
    async (method) => {
      delivery.dequeue.mockResolvedValue([batch('bad', 2), batch('good')]);
      delivery.send.mockRejectedValueOnce(
        method === 'split'
          ? new BatchRejectedException('rejected')
          : new Error('timeout'),
      );
      delivery[method].mockRejectedValue(new Error('database offline'));
      await expect(service.processBatch()).resolves.toBe(2);
      expect(delivery.markSent).toHaveBeenCalledWith('good', 'provider', now);
    },
  );
});
