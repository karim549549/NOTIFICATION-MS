jest.mock('../contracts', () => ({
  __esModule: true,
  ...jest.requireActual<typeof import('../contracts')>('../contracts'),
}));
import {
  Audience,
  Category,
  EmailLocale,
  EntityKind,
  PreferenceChannel,
  buildEnvelope,
  eventCancelled,
} from '../contracts';
import * as contracts from '../contracts';
import { Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { DeliveryService } from '../delivery/delivery.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PlatformService } from '../platform/platform.service';
import { PreferencesService } from '../preferences/preferences.service';
import { EnvelopeValidationHandler } from './handlers/envelope-validation.handler';
import { IngestionService } from './ingestion.service';
import { InvalidEnvelopeException } from './exceptions/invalid-envelope.exception';

describe('IngestionService', () => {
  const manager = {} as EntityManager;
  const notifications: jest.Mocked<
    Pick<NotificationsService, 'createRequest'>
  > = { createRequest: jest.fn() };
  const platform: jest.Mocked<Pick<PlatformService, 'createGroup'>> = {
    createGroup: jest.fn(),
  };
  const preferences: jest.Mocked<
    Pick<PreferencesService, 'findOptedOutUserIds'>
  > = { findOptedOutUserIds: jest.fn() };
  const delivery: jest.Mocked<Pick<DeliveryService, 'enqueueEmail'>> = {
    enqueueEmail: jest.fn(),
  };
  const transaction: jest.Mocked<Pick<TransactionManager, 'run'>> = {
    run: jest.fn(),
  };
  const validation = new EnvelopeValidationHandler();
  const service = new IngestionService(
    validation,
    transaction as unknown as TransactionManager,
    notifications as unknown as NotificationsService,
    platform as unknown as PlatformService,
    preferences as unknown as PreferencesService,
    delivery as unknown as DeliveryService,
  );
  const ctx = { messageId: 'message', occurredAt: '2026-12-13T10:00:00Z' };
  const makeEnvelope = () =>
    buildEnvelope(
      eventCancelled,
      {
        audiences: {
          [Audience.JobSeeker]: {
            inApp: {
              groups: [
                {
                  recipients: ['u1', 'u1', 'u2'],
                  entities: { [EntityKind.Event]: 'event' },
                },
              ],
            },
          },
        },
      },
      ctx,
    );
  beforeEach(() => {
    jest.restoreAllMocks();
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    preferences.findOptedOutUserIds.mockResolvedValue([]);
    notifications.createRequest.mockResolvedValue('request');
    transaction.run.mockImplementation(
      (work: (m: EntityManager) => Promise<unknown>) => work(manager),
    );
  });
  it('stores non-UUID ids as current behaviour and deduplicates users', async () => {
    const envelope = makeEnvelope();
    await service.ingest(envelope);
    expect(transaction.run).toHaveBeenCalledTimes(1);
    expect(notifications.createRequest).toHaveBeenCalledWith(manager, {
      messageId: 'message',
      audience: Audience.JobSeeker,
      key: 'event_cancelled',
      emailData: {},
      emailAttachments: null,
      priority: 600,
      occurredAt: new Date(ctx.occurredAt),
    });
    expect(platform.createGroup).toHaveBeenCalledWith(manager, {
      requestId: 'request',
      key: 'event_cancelled',
      category: Category.Events,
      companyId: null,
      entities: { event: 'event' },
      userIds: ['u1', 'u2'],
    });
    expect(delivery.enqueueEmail).toHaveBeenCalledWith(
      manager,
      'request',
      600,
      [],
      undefined,
      false,
    );
    expect(preferences.findOptedOutUserIds).toHaveBeenCalledWith({
      userIds: ['u1', 'u2'],
      companyId: null,
      category: Category.Events,
      notificationKey: 'event_cancelled',
      channel: PreferenceChannel.InApp,
    });
  });
  it('does not query opt-outs for mandatory in-app delivery', async () => {
    jest.spyOn(contracts, 'togglableChannels').mockReturnValue([]);
    await service.ingest(makeEnvelope());
    expect(preferences.findOptedOutUserIds).not.toHaveBeenCalled();
    expect(platform.createGroup).toHaveBeenCalledWith(manager, {
      requestId: 'request',
      key: 'event_cancelled',
      category: Category.Events,
      companyId: null,
      entities: { event: 'event' },
      userIds: ['u1', 'u2'],
    });
  });
  it('rejects the whole transaction when another audience fails after earlier writes', async () => {
    const envelope = makeEnvelope();
    envelope.audiences[Audience.Company] = {
      inApp: {
        groups: [
          {
            recipients: ['company-user'],
            entities: { event: 'event', company: 'company' },
          },
        ],
      },
    };
    const error = new Error('second audience insert failed');
    let completeFirstAudience: () => void = () => undefined;
    const firstAudienceWritten = new Promise<void>((resolve) => {
      completeFirstAudience = resolve;
    });
    notifications.createRequest.mockImplementation(async (_manager, input) => {
      if (input.audience === Audience.Company) {
        await firstAudienceWritten;
        throw error;
      }
      return 'request';
    });
    delivery.enqueueEmail.mockImplementation(async () => {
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
      [manager, Audience.JobSeeker],
      [manager, Audience.Company],
    ]);
    expect(platform.createGroup).toHaveBeenCalledTimes(1);
    expect(delivery.enqueueEmail).toHaveBeenCalledTimes(1);
    expect(transaction.run).toHaveBeenCalledTimes(1);
  });
  it('keeps users in their first company group as current behaviour, then applies scoped opt-outs', async () => {
    const envelope = makeEnvelope();
    delete envelope.audiences[Audience.JobSeeker];
    envelope.audiences[Audience.Company] = {
      inApp: {
        groups: [
          {
            recipients: ['u1', 'u2'],
            entities: { event: 'event', company: 'c1' },
          },
          {
            recipients: ['u2', 'u3'],
            entities: { event: 'event', company: 'c2' },
          },
          { recipients: ['u1'], entities: { event: 'event', company: 'c3' } },
        ],
      },
    };
    preferences.findOptedOutUserIds.mockImplementation(async (query) =>
      query.companyId === 'c2' ? ['u3'] : ['u1'],
    );
    await service.ingest(envelope);
    expect(preferences.findOptedOutUserIds.mock.calls).toEqual([
      [
        {
          userIds: ['u1', 'u2'],
          companyId: 'c1',
          category: Category.Events,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.InApp,
        },
      ],
      [
        {
          userIds: ['u3'],
          companyId: 'c2',
          category: Category.Events,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.InApp,
        },
      ],
    ]);
    expect(platform.createGroup.mock.calls).toEqual([
      [
        manager,
        {
          requestId: 'request',
          key: 'event_cancelled',
          category: Category.Events,
          companyId: 'c1',
          entities: { event: 'event', company: 'c1' },
          userIds: ['u2'],
        },
      ],
    ]);
  });
  it('skips audiences without recipients after opt-outs', async () => {
    preferences.findOptedOutUserIds.mockResolvedValue(['u1', 'u2']);
    await service.ingest(makeEnvelope());
    expect(notifications.createRequest).not.toHaveBeenCalled();
    expect(delivery.enqueueEmail).not.toHaveBeenCalled();
    expect(platform.createGroup).not.toHaveBeenCalled();
  });
  it('skips a previously stored audience', async () => {
    notifications.createRequest.mockResolvedValue(null);
    await service.ingest(makeEnvelope());
    expect(platform.createGroup).not.toHaveBeenCalled();
    expect(delivery.enqueueEmail).not.toHaveBeenCalled();
    expect(Logger.prototype.log).toHaveBeenCalledWith(
      `Skipped stored message message for ${Audience.JobSeeker}`,
    );
  });
  it.each([false, true])(
    'passes normalized email, attachments, schedules and sandbox=%s',
    async (sandbox) => {
      const envelope = makeEnvelope();
      envelope.settings.sandbox = sandbox;
      envelope.settings.priority = 900;
      envelope.audiences[Audience.JobSeeker]!.email = {
        data: { link: 'link' },
        attachments: [{ content: 'aGk=', filename: 'hi.txt' }],
        sendAt: '2026-12-15T10:00:00+03:00',
        personalizations: [
          { to: 'ONE@example.com', data: { locale: EmailLocale.En } },
          {
            to: 'one@example.com',
            cc: ['cc@example.com'],
            bcc: ['bcc@example.com'],
            data: { locale: EmailLocale.Ar },
            sendAt: '2026-12-16T10:00:00Z',
          },
        ],
      };
      envelope.audiences[Audience.Company] = {
        inApp: { groups: [] },
        email: {
          data: {},
          personalizations: [
            {
              to: 'company@example.com',
              data: {
                locale: EmailLocale.En,
                companyName: { en: 'Acme', ar: 'Acme' },
              },
            },
          ],
        },
      };
      await service.ingest(envelope);
      expect(notifications.createRequest).toHaveBeenCalledTimes(2);
      expect(notifications.createRequest).toHaveBeenCalledWith(manager, {
        messageId: 'message',
        audience: Audience.JobSeeker,
        key: 'event_cancelled',
        emailData: { link: 'link' },
        emailAttachments: [{ content: 'aGk=', filename: 'hi.txt' }],
        priority: 900,
        occurredAt: new Date(ctx.occurredAt),
      });
      expect(delivery.enqueueEmail).toHaveBeenCalledWith(
        manager,
        'request',
        900,
        [
          {
            address: 'one@example.com',
            locale: EmailLocale.Ar,
            cc: [{ address: 'cc@example.com' }],
            bcc: [{ address: 'bcc@example.com' }],
            personalization: undefined,
            sendAt: new Date('2026-12-16T10:00:00Z'),
          },
        ],
        new Date('2026-12-15T10:00:00+03:00'),
        sandbox,
      );
      expect(delivery.enqueueEmail).toHaveBeenCalledWith(
        manager,
        'request',
        900,
        [
          {
            address: 'company@example.com',
            locale: EmailLocale.En,
            cc: undefined,
            bcc: undefined,
            personalization: { companyName: { en: 'Acme', ar: 'Acme' } },
            sendAt: undefined,
          },
        ],
        undefined,
        sandbox,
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
  it.each(['preferences', 'request', 'group', 'email', 'transaction'] as const)(
    'propagates %s failure so the transaction cannot commit',
    async (stage) => {
      const error = new Error(stage);
      const mocks = {
        preferences: preferences.findOptedOutUserIds,
        request: notifications.createRequest,
        group: platform.createGroup,
        email: delivery.enqueueEmail,
        transaction: transaction.run,
      };
      mocks[stage].mockRejectedValue(error);
      await expect(service.ingest(makeEnvelope())).rejects.toBe(error);
      if (stage === 'group')
        expect(delivery.enqueueEmail).not.toHaveBeenCalled();
    },
  );

  it('starts audience writes concurrently as current behaviour inside one transaction', async () => {
    const envelope = makeEnvelope();
    envelope.audiences[Audience.Admin] = {
      inApp: {
        groups: [{ recipients: ['admin'], entities: { event: 'event' } }],
      },
    };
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
      [manager, Audience.JobSeeker],
      [manager, Audience.Admin],
    ]);
    expect(platform.createGroup).not.toHaveBeenCalled();
    release();
    await work;
    expect(transaction.run).toHaveBeenCalledTimes(1);
    expect(platform.createGroup).toHaveBeenCalledTimes(2);
    expect(delivery.enqueueEmail).toHaveBeenCalledTimes(2);
  });
});
