import {
  Audience,
  Channel,
  Locale,
  buildEnvelope,
  orderConfirmed,
} from '../contracts';
import { Logger } from '@nestjs/common';
import type { Transaction } from '../database/database.types';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { DeliveryService } from '../delivery/delivery.service';
import { NotificationsService } from '../notifications/notifications.service';
import { EnvelopeValidationHandler } from './handlers/envelope-validation.handler';
import { IngestionService } from './ingestion.service';
import { InvalidEnvelopeException } from './exceptions/invalid-envelope.exception';

describe('IngestionService', () => {
  const manager = {} as Transaction;
  const notifications: jest.Mocked<
    Pick<NotificationsService, 'createRequest'>
  > = { createRequest: jest.fn() };
  const delivery: jest.Mocked<Pick<DeliveryService, 'enqueue'>> = {
    enqueue: jest.fn(),
  };
  const transaction: jest.Mocked<Pick<TransactionManager, 'run'>> = {
    run: jest.fn(),
  };
  const validation = new EnvelopeValidationHandler();
  const service = new IngestionService(
    validation,
    transaction as unknown as TransactionManager,
    notifications as unknown as NotificationsService,
    delivery as unknown as DeliveryService,
  );
  const ctx = { messageId: 'message', occurredAt: '2026-12-13T10:00:00Z' };
  const emailTo = (...addresses: string[]) => ({
    data: {},
    recipients: {
      email: addresses.map((to) => ({ to, locale: Locale.En })),
    },
  });
  const makeEnvelope = () =>
    buildEnvelope(
      orderConfirmed,
      {
        audiences: {
          [Audience.Customer]: emailTo('customer@example.com'),
        },
      },
      ctx,
    );
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    notifications.createRequest.mockResolvedValue('request');
    transaction.run.mockImplementation(
      (work: (m: Transaction) => Promise<unknown>) => work(manager),
    );
  });
  it('stores one request per audience and queues its recipients', async () => {
    await service.ingest(makeEnvelope());
    expect(transaction.run).toHaveBeenCalledTimes(1);
    expect(notifications.createRequest).toHaveBeenCalledWith(manager, {
      messageId: 'message',
      audience: Audience.Customer,
      key: 'order_confirmed',
      data: {},
      attachments: null,
      priority: 500,
      occurredAt: new Date(ctx.occurredAt),
    });
    expect(delivery.enqueue).toHaveBeenCalledWith(manager, {
      requestId: 'request',
      channel: Channel.Email,
      recipients: [
        expect.objectContaining({ address: 'customer@example.com' }),
      ],
      priority: 500,
      sendAt: undefined,
      sandbox: false,
    });
  });
  it('rejects the whole transaction when another audience fails after earlier writes', async () => {
    const envelope = makeEnvelope();
    envelope.audiences[Audience.Merchant] = emailTo('merchant@example.com');
    const error = new Error('second audience insert failed');
    let completeFirstAudience: () => void = () => undefined;
    const firstAudienceWritten = new Promise<void>((resolve) => {
      completeFirstAudience = resolve;
    });
    notifications.createRequest.mockImplementation(async (_manager, input) => {
      if (input.audience === Audience.Merchant) {
        await firstAudienceWritten;
        throw error;
      }
      return 'request';
    });
    delivery.enqueue.mockImplementation(async () => {
      completeFirstAudience();
    });
    await expect(service.ingest(envelope)).rejects.toBe(error);
    await expect(transaction.run.mock.results[0].value).rejects.toBe(error);
    expect(
      notifications.createRequest.mock.calls.map(([m, input]) => [
        m,
        input.audience,
      ]),
    ).toEqual([
      [manager, Audience.Customer],
      [manager, Audience.Merchant],
    ]);
    expect(delivery.enqueue).toHaveBeenCalledTimes(1);
    expect(transaction.run).toHaveBeenCalledTimes(1);
  });
  it('skips audiences without recipients', async () => {
    const envelope = makeEnvelope();
    envelope.audiences[Audience.Customer] = emailTo();
    await service.ingest(envelope);
    expect(notifications.createRequest).not.toHaveBeenCalled();
    expect(delivery.enqueue).not.toHaveBeenCalled();
  });
  it('skips a previously stored audience', async () => {
    notifications.createRequest.mockResolvedValue(null);
    await service.ingest(makeEnvelope());
    expect(delivery.enqueue).not.toHaveBeenCalled();
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      `Skipped stored message message for ${Audience.Customer}`,
    );
  });
  it.each([false, true])(
    'queues each channel with normalized recipients and sandbox=%s',
    async (sandbox) => {
      const envelope = makeEnvelope();
      envelope.settings.sandbox = sandbox;
      envelope.audiences[Audience.Customer] = {
        data: { orderNumber: 'A-1' },
        attachments: [{ content: 'aGk=', filename: 'hi.txt' }],
        sendAt: '2026-12-15T10:00:00+03:00',
        recipients: {
          email: [
            { to: 'ONE@example.com', locale: Locale.En },
            {
              to: ' one@example.com ',
              locale: Locale.Ar,
              cc: ['cc@example.com'],
              bcc: ['bcc@example.com'],
              sendAt: '2026-12-16T10:00:00Z',
            },
          ],
          push: [
            { to: 'DeviceToken', locale: Locale.En, data: { name: 'One' } },
          ],
        },
      };
      await service.ingest(envelope);
      expect(notifications.createRequest).toHaveBeenCalledTimes(1);
      const shared = {
        requestId: 'request',
        priority: 500,
        sendAt: new Date('2026-12-15T10:00:00+03:00'),
        sandbox,
      };
      expect(delivery.enqueue.mock.calls.map(([, request]) => request)).toEqual(
        [
          {
            ...shared,
            channel: Channel.Email,
            recipients: [
              {
                address: 'one@example.com',
                locale: Locale.Ar,
                cc: [{ address: 'cc@example.com' }],
                bcc: [{ address: 'bcc@example.com' }],
                personalization: undefined,
                sendAt: new Date('2026-12-16T10:00:00Z'),
              },
            ],
          },
          {
            ...shared,
            channel: Channel.Push,
            recipients: [
              {
                address: 'DeviceToken',
                locale: Locale.En,
                cc: undefined,
                bcc: undefined,
                personalization: { name: 'One' },
                sendAt: undefined,
              },
            ],
          },
        ],
      );
    },
  );
  it('rejects before starting a transaction', async () => {
    const envelope = makeEnvelope();
    envelope.key = 'unknown';
    await expect(service.ingest(envelope)).rejects.toBeInstanceOf(
      InvalidEnvelopeException,
    );
    expect(transaction.run).not.toHaveBeenCalled();
  });
  it.each(['request', 'email', 'transaction'] as const)(
    'propagates %s failure so the transaction cannot commit',
    async (stage) => {
      const error = new Error(stage);
      const mocks = {
        request: notifications.createRequest,
        email: delivery.enqueue,
        transaction: transaction.run,
      };
      mocks[stage].mockRejectedValue(error);
      await expect(service.ingest(makeEnvelope())).rejects.toBe(error);
    },
  );

  it('starts audience writes concurrently as current behaviour inside one transaction', async () => {
    const envelope = makeEnvelope();
    envelope.audiences[Audience.Merchant] = emailTo('merchant@example.com');
    let release: () => void = () => undefined;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    notifications.createRequest.mockImplementation(async () => {
      await pending;
      return 'request';
    });
    const work = service.ingest(envelope);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(
      notifications.createRequest.mock.calls.map(([m, input]) => [
        m,
        input.audience,
      ]),
    ).toEqual([
      [manager, Audience.Customer],
      [manager, Audience.Merchant],
    ]);
    release();
    await work;
    expect(transaction.run).toHaveBeenCalledTimes(1);
    expect(delivery.enqueue).toHaveBeenCalledTimes(2);
  });
});
