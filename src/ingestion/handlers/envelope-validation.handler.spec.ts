jest.mock('../../contracts', () => ({
  __esModule: true,
  ...jest.requireActual<typeof import('../../contracts')>('../../contracts'),
}));
import * as contracts from '../../contracts';
import {
  Audience,
  EmailLocale,
  EntityKind,
  NotificationDefinition,
  NotificationEnvelope,
  buildEnvelope,
  eventCancelled,
  EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES,
} from '../../contracts';
import { EnvelopeValidationHandler } from './envelope-validation.handler';
import { InvalidEnvelopeException } from '../exceptions/invalid-envelope.exception';

describe('EnvelopeValidationHandler', () => {
  const handler = new EnvelopeValidationHandler();
  const makeEnvelope = () =>
    buildEnvelope(
      eventCancelled,
      {
        audiences: {
          [Audience.Company]: {
            inApp: {
              groups: [
                {
                  recipients: ['user'],
                  entities: {
                    [EntityKind.Event]: 'event',
                    [EntityKind.Company]: 'company',
                  },
                },
              ],
            },
            email: {
              data: {
                eventTitle: { en: 'Event', ar: 'Event' },
                eventLocation: { en: 'Here', ar: 'Here' },
                startDate: '2026-12-13T10:00:00Z',
                link: 'https://example.com',
              },
              personalizations: [
                {
                  to: 'user@example.com',
                  data: {
                    locale: EmailLocale.En,
                    companyName: { en: 'Acme', ar: 'Acme' },
                  },
                },
              ],
            },
          },
        },
      },
      { messageId: 'message', occurredAt: '2026-12-13T10:00:00Z' },
    );
  afterEach(() => jest.restoreAllMocks());
  it('accepts the contract-built envelope', () =>
    expect(handler.validateEnvelope(makeEnvelope())).toBeUndefined());
  it.each([0, 1000])('accepts inclusive priority boundary %s', (priority) => {
    const envelope = makeEnvelope();
    envelope.settings.priority = priority;
    expect(handler.validateEnvelope(envelope)).toBeUndefined();
  });
  it.each<[string, (e: NotificationEnvelope) => void, string]>([
    [
      'unknown key',
      (e) => {
        e.key = 'unknown';
      },
      'Unknown key: unknown',
    ],
    [
      'low priority',
      (e) => {
        e.settings.priority = -1;
      },
      'Priority out of range: -1',
    ],
    [
      'high priority',
      (e) => {
        e.settings.priority = 1001;
      },
      'Priority out of range: 1001',
    ],
    [
      'fraction priority',
      (e) => {
        e.settings.priority = 1.5;
      },
      'Priority out of range: 1.5',
    ],
    [
      'bad date',
      (e) => {
        e.occurredAt = 'invalid';
      },
      'Invalid occurredAt: invalid',
    ],
    [
      'missing entity',
      (e) => {
        delete e.audiences[Audience.Company]!.inApp.groups[0].entities[
          EntityKind.Event
        ];
      },
      `Audience ${Audience.Company} of event_cancelled has a group missing the event entity id`,
    ],
    [
      'extra entity',
      (e) => {
        e.audiences[Audience.JobSeeker] = {
          inApp: {
            groups: [
              { recipients: ['u'], entities: { event: 'e', company: 'c' } },
            ],
          },
        };
      },
      `Audience ${Audience.JobSeeker} of event_cancelled has a group with the undeclared company entity id`,
    ],
    [
      'missing personalization',
      (e) => {
        e.audiences[Audience.Company]!.email!.personalizations[0].data = {
          locale: EmailLocale.En,
        };
      },
      `Audience ${Audience.Company} of event_cancelled: personalization is required for entry 0`,
    ],
    [
      'undeclared personalization',
      (e) => {
        e.audiences[Audience.JobSeeker] = {
          inApp: { groups: [] },
          email: {
            data: {},
            personalizations: [
              {
                to: 'u@example.com',
                data: { locale: EmailLocale.En, companyName: 'extra' },
              },
            ],
          },
        };
      },
      `Audience ${Audience.JobSeeker} of event_cancelled: personalization is not declared for entry 0`,
    ],
  ])(
    'rejects %s with the typed error and precise reason',
    (_name, mutate, message) => {
      const envelope = makeEnvelope();
      mutate(envelope);
      expect(() => handler.validateEnvelope(envelope)).toThrow(
        new InvalidEnvelopeException(message),
      );
      expect(() => handler.validateEnvelope(envelope)).toThrow(
        InvalidEnvelopeException,
      );
      expect(new InvalidEnvelopeException(message).name).toBe(
        'InvalidEnvelopeException',
      );
    },
  );
  it.each([0, 1])(
    'checks total decoded attachment bytes at the limit plus %s',
    (extra) => {
      const envelope = makeEnvelope();
      envelope.audiences[Audience.Company]!.email!.attachments = [
        {
          content: Buffer.alloc(EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES - 1).toString(
            'base64',
          ),
          filename: 'one',
        },
        {
          content: Buffer.alloc(1 + extra).toString('base64'),
          filename: 'two',
        },
      ];
      if (extra)
        expect(() => handler.validateEnvelope(envelope)).toThrow(
          new InvalidEnvelopeException(
            `Audience ${Audience.Company} of event_cancelled: attachments exceed ${EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES} bytes`,
          ),
        );
      else expect(handler.validateEnvelope(envelope)).toBeUndefined();
    },
  );
  it('rejects an undeclared audience using the resolved definition', () => {
    const definition: NotificationDefinition = {
      ...eventCancelled,
      audiences: {},
    };
    jest
      .spyOn(contracts, 'byKey')
      .mockReturnValue(definition as unknown as typeof eventCancelled);
    expect(() => handler.validateEnvelope(makeEnvelope())).toThrow(
      new InvalidEnvelopeException(
        `Audience ${Audience.Company} is not declared by event_cancelled`,
      ),
    );
  });
  it('rejects email when the resolved audience does not send email', () => {
    const definition: NotificationDefinition = {
      ...eventCancelled,
      audiences: {
        [Audience.Company]: {
          inApp: { entities: [EntityKind.Event, EntityKind.Company] },
          preference: 'mandatory',
        },
      },
    };
    jest
      .spyOn(contracts, 'byKey')
      .mockReturnValue(definition as unknown as typeof eventCancelled);
    expect(() => handler.validateEnvelope(makeEnvelope())).toThrow(
      new InvalidEnvelopeException(
        `Audience ${Audience.Company} of event_cancelled does not send email`,
      ),
    );
  });
});
