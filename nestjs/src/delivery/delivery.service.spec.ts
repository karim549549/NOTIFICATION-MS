import { Audience, Channel, Locale } from '../contracts';
import type { Transaction } from '../database/database.types';
import { NotificationRequest } from '../notifications/entities/notification-request.table';
import { DeliveryService } from './delivery.service';
import { ClaimedBatch } from './entities/outbound-batch.table';
import { DeliveryStatus } from './enums/delivery-status.enum';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import { ChannelTransport } from './integrations/transports';
import { DeliveryRecipient } from './interfaces/delivery-recipient.interface';

describe('DeliveryService', () => {
  const manager = {} as Transaction;
  let query: jest.Mocked<
    Pick<
      OutboundBatchQueryHandler,
      'insertBatches' | 'dequeue' | 'markSent' | 'recordFailure'
    >
  >;
  let transports: Record<Channel, jest.Mocked<ChannelTransport>>;
  let service: DeliveryService;
  const recipient = (
    index: number,
    extra: Partial<DeliveryRecipient> = {},
  ): DeliveryRecipient => ({
    address: `person${index}@example.test`,
    locale: Locale.En,
    ...extra,
  });
  const batch = (count = 3): ClaimedBatch =>
    ({
      id: 'batch',
      requestId: 'request',
      channel: Channel.Email,
      locale: Locale.En,
      priority: 600,
      recipients: Array.from({ length: count }, (_, index) => ({
        address: `${index}@example.test`,
      })),
      request: {
        key: 'order_confirmed',
        audience: Audience.Merchant,
        data: {
          orderNumber: 'A-100',
          total: '10.00',
          link: 'https://example.test',
        },
        attachments: null,
      } as NotificationRequest,
    }) as ClaimedBatch;

  const enqueue = (
    recipients: readonly DeliveryRecipient[],
    options: {
      priority?: number;
      sendAt?: Date;
      sandbox?: boolean;
      channel?: Channel;
    } = {},
  ) =>
    service.enqueue(manager, {
      requestId: 'request',
      channel: options.channel ?? Channel.Email,
      priority: options.priority ?? 1,
      recipients,
      sendAt: options.sendAt,
      sandbox: options.sandbox ?? false,
    });
  const transportMock = (): jest.Mocked<ChannelTransport> => ({
    maxRecipientsPerBatch: 3,
    send: jest.fn().mockResolvedValue({ providerMessageId: 'provider' }),
  });

  beforeEach(() => {
    query = {
      insertBatches: jest.fn().mockResolvedValue(undefined),
      dequeue: jest.fn().mockResolvedValue([]),
      markSent: jest.fn().mockResolvedValue(true),
      recordFailure: jest.fn().mockResolvedValue(true),
    };
    transports = {
      [Channel.Email]: transportMock(),
      [Channel.Sms]: transportMock(),
      [Channel.Whatsapp]: transportMock(),
      [Channel.Push]: transportMock(),
    };
    service = new DeliveryService(
      query as unknown as OutboundBatchQueryHandler,
      transports[Channel.Email],
      transports[Channel.Sms],
      transports[Channel.Whatsapp],
      transports[Channel.Push],
    );
  });

  it.each([true, false])(
    'holds every batch exactly when sandbox is %s',
    async (held) => {
      await enqueue([recipient(1)], { priority: 7, sandbox: held });
      expect(query.insertBatches).toHaveBeenCalledWith(manager, [
        {
          requestId: 'request',
          channel: Channel.Email,
          locale: Locale.En,
          priority: 7,
          nextAttemptAt: undefined,
          status: held ? DeliveryStatus.Sandboxed : undefined,
          recipients: [
            {
              address: 'person1@example.test',
              cc: undefined,
              bcc: undefined,
              personalization: undefined,
            },
          ],
        },
      ]);
    },
  );

  it('groups by locale and effective send time, preserving recipient fields', async () => {
    const due = new Date('2026-01-01T00:00:00Z');
    const later = new Date('2026-01-02T00:00:00Z');
    const cc = [{ address: 'cc@example.test', name: 'CC' }];
    const bcc = [{ address: 'bcc@example.test' }];
    const personalization = { firstName: 'Example' };
    await enqueue(
      [
        recipient(1, { cc, bcc, personalization }),
        recipient(2, { sendAt: due }),
        recipient(3, { locale: Locale.Ar }),
        recipient(4, { sendAt: later }),
        recipient(5),
      ],
      { priority: 9, sendAt: due },
    );
    const batches = query.insertBatches.mock.calls[0][1];
    expect(
      batches.map(({ locale, nextAttemptAt, recipients }) => ({
        locale,
        nextAttemptAt,
        addresses: recipients.map((entry) => entry.address),
      })),
    ).toEqual([
      {
        locale: Locale.En,
        nextAttemptAt: due,
        addresses: ['person1@example.test'],
      },
      {
        locale: Locale.En,
        nextAttemptAt: due,
        addresses: ['person2@example.test', 'person5@example.test'],
      },
      {
        locale: Locale.Ar,
        nextAttemptAt: due,
        addresses: ['person3@example.test'],
      },
      {
        locale: Locale.En,
        nextAttemptAt: later,
        addresses: ['person4@example.test'],
      },
    ]);
    expect(batches[0].recipients).toEqual([
      {
        address: 'person1@example.test',
        cc,
        bcc,
        personalization,
      },
    ]);
    expect(
      batches.every(
        (entry) => entry.priority === 9 && entry.requestId === 'request',
      ),
    ).toBe(true);
  });

  it.each([0, 1, 3, 4, 7])(
    'cuts %i primary addresses at the configured boundary',
    async (count) => {
      await enqueue(
        Array.from({ length: count }, (_, index) => recipient(index)),
      );
      const batches = query.insertBatches.mock.calls[0][1];
      expect(batches.map((entry) => entry.recipients.length)).toEqual(
        count === 0
          ? []
          : Array.from({ length: Math.ceil(count / 3) }, (_, index) =>
              Math.min(3, count - index * 3),
            ),
      );
      expect(
        batches.flatMap((entry) =>
          entry.recipients.map((person) => person.address),
        ),
      ).toEqual(
        Array.from(
          { length: count },
          (_, index) => `person${index}@example.test`,
        ),
      );
    },
  );

  it('counts cc and bcc together when cutting batches', async () => {
    await enqueue([
      recipient(1, { cc: [{ address: 'cc@example.test' }] }),
      recipient(2),
      recipient(3, { bcc: [{ address: 'bcc@example.test' }] }),
      recipient(4),
    ]);
    expect(
      query.insertBatches.mock.calls[0][1].map((entry) =>
        entry.recipients.map((person) => person.address),
      ),
    ).toEqual([
      ['person1@example.test', 'person2@example.test'],
      ['person3@example.test', 'person4@example.test'],
    ]);
  });

  it('dequeues every channel with the caller limit and lease', async () => {
    const batches = [batch()];
    query.dequeue.mockResolvedValue(batches);
    await expect(service.dequeue(12, 120)).resolves.toBe(batches);
    expect(query.dequeue).toHaveBeenCalledWith(Object.values(Channel), 12, 120);
  });

  it.each(Object.values(Channel))(
    'cuts and sends %s batches through its own transport',
    async (channel) => {
      await enqueue([recipient(1)], { channel });
      expect(query.insertBatches.mock.calls[0][1][0].channel).toBe(channel);
      const queued = batch();
      queued.channel = channel;
      await service.send(queued);
      for (const other of Object.values(Channel)) {
        expect(transports[other].send).toHaveBeenCalledTimes(
          other === channel ? 1 : 0,
        );
      }
    },
  );

  it.each([null, [{ filename: 'file.txt', content: 'YQ==' }]])(
    'sends the stored request and attachments %j',
    async (attachments) => {
      const queued = batch();
      queued.request.attachments = attachments;
      await expect(service.send(queued)).resolves.toEqual({
        providerMessageId: 'provider',
      });
      expect(transports[Channel.Email].send).toHaveBeenCalledWith({
        batchId: 'batch',
        notificationKey: 'order_confirmed',
        audience: Audience.Merchant,
        locale: Locale.En,
        data: queued.request.data,
        attachments: attachments ?? undefined,
        recipients: queued.recipients,
      });
    },
  );

  it.each([true, false])(
    'returns the persistence outcome %s for sent and failed records',
    async (changed) => {
      query.markSent.mockResolvedValue(changed);
      query.recordFailure.mockResolvedValue(changed);
      const now = new Date();
      const failure = {
        status: DeliveryStatus.Dead as const,
        nextAttemptAt: now,
        lastError: 'rejected',
      };
      await expect(service.markSent('batch', 'provider', now)).resolves.toBe(
        changed,
      );
      expect(query.markSent).toHaveBeenCalledWith('batch', 'provider', now);
      await expect(service.recordFailure('batch', failure)).resolves.toBe(
        changed,
      );
      expect(query.recordFailure).toHaveBeenCalledWith('batch', failure);
    },
  );

  it.each(['insertBatches', 'dequeue', 'markSent', 'recordFailure'] as const)(
    'propagates %s persistence errors',
    async (method) => {
      const error = new Error('database unavailable');
      query[method].mockRejectedValue(error);
      const operations = {
        insertBatches: () => enqueue([recipient(1)]),
        dequeue: () => service.dequeue(1, 120),
        markSent: () => service.markSent('batch', 'provider', new Date()),
        recordFailure: () =>
          service.recordFailure('batch', {
            status: DeliveryStatus.Dead,
            nextAttemptAt: new Date(),
            lastError: 'failed',
          }),
      };
      await expect(operations[method]()).rejects.toBe(error);
    },
  );

  it('propagates transport failures without recording an outcome', async () => {
    const error = new Error('offline');
    transports[Channel.Email].send.mockRejectedValue(error);
    await expect(service.send(batch())).rejects.toBe(error);
    expect(query.markSent).not.toHaveBeenCalled();
    expect(query.recordFailure).not.toHaveBeenCalled();
  });
});
