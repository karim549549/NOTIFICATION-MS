import { Audience, EmailLocale } from '../contracts';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { NotificationRequest } from '../notifications/entities/notification-request.entity';
import { DeliveryService } from './delivery.service';
import { OutboundBatch } from './entities/outbound-batch.entity';
import { DeliveryChannel } from './enums/delivery-channel.enum';
import { DeliveryStatus } from './enums/delivery-status.enum';
import { PermanentDeliveryException } from './exceptions/permanent-delivery.exception';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import { EmailTransport } from './integrations/email-transport';
import { EmailRecipient } from './interfaces/email-recipient.interface';
import { DeliveryChannelPolicy } from './policies/delivery-channel.policy';
import { EmailSandboxPolicy } from './policies/email-sandbox.policy';

describe('DeliveryService', () => {
  const manager = {} as EntityManager;
  let query: jest.Mocked<
    Pick<
      OutboundBatchQueryHandler,
      'insertBatches' | 'dequeue' | 'markSent' | 'recordFailure' | 'markSplit'
    >
  >;
  let transport: jest.Mocked<EmailTransport>;
  let transaction: jest.Mocked<Pick<TransactionManager, 'run'>>;
  let sandbox: EmailSandboxPolicy;
  let service: DeliveryService;
  const recipient = (
    index: number,
    extra: Partial<EmailRecipient> = {},
  ): EmailRecipient => ({
    address: `person${index}@example.test`,
    locale: EmailLocale.En,
    ...extra,
  });
  const batch = (count = 3): OutboundBatch =>
    Object.assign(new OutboundBatch(), {
      id: 'batch',
      requestId: 'request',
      channel: DeliveryChannel.Email,
      locale: EmailLocale.En,
      priority: 600,
      recipients: Array.from({ length: count }, (_, index) => ({
        address: `${index}@example.test`,
      })),
      request: Object.assign(new NotificationRequest(), {
        key: 'event_cancelled',
        audience: Audience.Company,
        emailData: {
          eventTitle: { en: 'Event', ar: 'Event' },
          eventLocation: { en: 'Venue', ar: 'Venue' },
          startDate: '2026-12-13',
          link: 'https://example.test',
        },
        emailAttachments: null,
      } satisfies Partial<NotificationRequest>),
    } satisfies Partial<OutboundBatch>);

  beforeEach(() => {
    query = {
      insertBatches: jest.fn().mockResolvedValue(undefined),
      dequeue: jest.fn().mockResolvedValue([]),
      markSent: jest.fn().mockResolvedValue(true),
      recordFailure: jest.fn().mockResolvedValue(true),
      markSplit: jest.fn().mockResolvedValue(true),
    };
    transport = {
      send: jest.fn().mockResolvedValue({ providerMessageId: 'provider' }),
    };
    transaction = { run: jest.fn() };
    transaction.run.mockImplementation(async (work) => work(manager));
    sandbox = new EmailSandboxPolicy();
    service = new DeliveryService(
      new ConfigService({ sendgrid: { maxAddressesPerBatch: 3 } }),
      query as unknown as OutboundBatchQueryHandler,
      transport,
      sandbox,
      new DeliveryChannelPolicy(),
      transaction as unknown as TransactionManager,
    );
  });

  it.each([true, false])(
    'holds every batch exactly when sandbox is %s',
    async (held) => {
      const decide = jest.spyOn(sandbox, 'decide');
      await service.enqueueEmail(
        manager,
        'request',
        7,
        [recipient(1)],
        undefined,
        held,
      );
      expect(decide).toHaveBeenCalledTimes(1);
      expect(decide).toHaveBeenCalledWith({ sandbox: held });
      expect(query.insertBatches).toHaveBeenCalledWith(manager, [
        {
          requestId: 'request',
          channel: DeliveryChannel.Email,
          locale: EmailLocale.En,
          priority: 7,
          nextAttemptAt: undefined,
          status: held ? DeliveryStatus.Sandboxed : undefined,
          recipients: [
            {
              address: 'person1@example.test',
              name: undefined,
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
    const personalization = { companyName: 'Example' };
    await service.enqueueEmail(
      manager,
      'request',
      9,
      [
        recipient(1, { name: 'One', cc, bcc, personalization }),
        recipient(2, { sendAt: due }),
        recipient(3, { locale: EmailLocale.Ar }),
        recipient(4, { sendAt: later }),
        recipient(5),
      ],
      due,
      false,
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
        locale: EmailLocale.En,
        nextAttemptAt: due,
        addresses: ['person1@example.test'],
      },
      {
        locale: EmailLocale.En,
        nextAttemptAt: due,
        addresses: ['person2@example.test', 'person5@example.test'],
      },
      {
        locale: EmailLocale.Ar,
        nextAttemptAt: due,
        addresses: ['person3@example.test'],
      },
      {
        locale: EmailLocale.En,
        nextAttemptAt: later,
        addresses: ['person4@example.test'],
      },
    ]);
    expect(batches[0].recipients).toEqual([
      {
        address: 'person1@example.test',
        name: 'One',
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
      await service.enqueueEmail(
        manager,
        'request',
        1,
        Array.from({ length: count }, (_, index) => recipient(index)),
        undefined,
        false,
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
    await service.enqueueEmail(
      manager,
      'request',
      1,
      [
        recipient(1, { cc: [{ address: 'cc@example.test' }] }),
        recipient(2),
        recipient(3, { bcc: [{ address: 'bcc@example.test' }] }),
        recipient(4),
      ],
      undefined,
      false,
    );
    expect(
      query.insertBatches.mock.calls[0][1].map((entry) =>
        entry.recipients.map((person) => person.address),
      ),
    ).toEqual([
      ['person1@example.test', 'person2@example.test'],
      ['person3@example.test', 'person4@example.test'],
    ]);
  });

  it.failing(
    'rejects a single personalization exceeding the address limit before enqueueing',
    async () => {
      await expect(
        Promise.resolve().then(() =>
          service.enqueueEmail(
            manager,
            'request',
            1,
            [
              recipient(1, {
                cc: Array.from({ length: 3 }, (_, index) => ({
                  address: `cc${index}@example.test`,
                })),
              }),
            ],
            undefined,
            false,
          ),
        ),
      ).rejects.toBeInstanceOf(PermanentDeliveryException);
      expect(query.insertBatches).not.toHaveBeenCalled();
    },
  );

  it('dequeues supported channels with the caller limit and lease', async () => {
    const batches = [batch()];
    query.dequeue.mockResolvedValue(batches);
    await expect(service.dequeue(12, 120)).resolves.toBe(batches);
    expect(query.dequeue).toHaveBeenCalledWith(
      [DeliveryChannel.Email],
      12,
      120,
    );
  });

  it.each([null, [{ filename: 'file.txt', content: 'YQ==' }]])(
    'sends the stored request and attachments %j',
    async (attachments) => {
      const queued = batch();
      queued.request.emailAttachments = attachments;
      await expect(service.send(queued)).resolves.toEqual({
        providerMessageId: 'provider',
      });
      expect(transport.send).toHaveBeenCalledWith({
        batchId: 'batch',
        notificationKey: 'event_cancelled',
        audience: Audience.Company,
        locale: EmailLocale.En,
        data: queued.request.emailData,
        attachments: attachments ?? undefined,
        recipients: queued.recipients,
      });
    },
  );

  it.each([DeliveryChannel.Sms, DeliveryChannel.Whatsapp])(
    'rejects unsupported channel %s permanently',
    (channel) => {
      const queued = batch();
      queued.channel = channel;
      expect(() => service.send(queued)).toThrow(
        new PermanentDeliveryException(`No transport for channel ${channel}`),
      );
      expect(transport.send).not.toHaveBeenCalled();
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

  it.each([2, 3, 4, 5])(
    'splits %i recipients into two fresh batches atomically',
    async (count) => {
      const queued = batch(count);
      await service.split(queued, 'bad batch');
      expect(transaction.run).toHaveBeenCalledTimes(1);
      expect(query.markSplit).toHaveBeenCalledWith(
        manager,
        'batch',
        'bad batch',
      );
      expect(query.insertBatches).toHaveBeenCalledWith(
        manager,
        [
          queued.recipients.slice(0, Math.ceil(count / 2)),
          queued.recipients.slice(Math.ceil(count / 2)),
        ].map((recipients) => ({
          requestId: 'request',
          channel: DeliveryChannel.Email,
          locale: EmailLocale.En,
          priority: 600,
          recipients,
        })),
      );
      expect(query.markSplit.mock.invocationCallOrder[0]).toBeLessThan(
        query.insertBatches.mock.invocationCallOrder[0],
      );
    },
  );

  it('does not duplicate halves after another worker has closed the batch', async () => {
    query.markSplit.mockResolvedValue(false);
    await service.split(batch(), 'rejected');
    expect(query.insertBatches).not.toHaveBeenCalled();
  });

  it.each(['transaction', 'insert'] as const)(
    'propagates a split %s failure so the transaction can roll back',
    async (step) => {
      const error = new Error('database unavailable');
      if (step === 'transaction') transaction.run.mockRejectedValue(error);
      else query.insertBatches.mockRejectedValue(error);
      await expect(service.split(batch(), 'rejected')).rejects.toBe(error);
      if (step === 'transaction') {
        expect(query.markSplit).not.toHaveBeenCalled();
        expect(query.insertBatches).not.toHaveBeenCalled();
      } else {
        expect(query.markSplit).toHaveBeenCalledWith(
          manager,
          'batch',
          'rejected',
        );
        expect(query.insertBatches).toHaveBeenCalledTimes(1);
      }
    },
  );

  it.each([
    'insertBatches',
    'dequeue',
    'markSent',
    'recordFailure',
    'markSplit',
  ] as const)('propagates %s persistence errors', async (method) => {
    const error = new Error('database unavailable');
    query[method].mockRejectedValue(error);
    const operations = {
      insertBatches: () =>
        service.enqueueEmail(
          manager,
          'request',
          1,
          [recipient(1)],
          undefined,
          false,
        ),
      dequeue: () => service.dequeue(1, 120),
      markSent: () => service.markSent('batch', 'provider', new Date()),
      recordFailure: () =>
        service.recordFailure('batch', {
          status: DeliveryStatus.Dead,
          nextAttemptAt: new Date(),
          lastError: 'failed',
        }),
      markSplit: () => service.split(batch(), 'failed'),
    };
    await expect(operations[method]()).rejects.toBe(error);
  });

  it('propagates transport failures without recording an outcome', async () => {
    const error = new Error('offline');
    transport.send.mockRejectedValue(error);
    await expect(service.send(batch())).rejects.toBe(error);
    expect(query.markSent).not.toHaveBeenCalled();
    expect(query.recordFailure).not.toHaveBeenCalled();
  });
});
