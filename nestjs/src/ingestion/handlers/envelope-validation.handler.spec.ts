jest.mock('../../contracts', () => ({
  __esModule: true,
  ...jest.requireActual<typeof import('../../contracts')>('../../contracts'),
}));
import * as contracts from '../../contracts';
import {
  Audience,
  Locale,
  NotificationDefinition,
  NotificationEnvelope,
  buildEnvelope,
  orderConfirmed,
  ATTACHMENTS_MAX_TOTAL_BYTES,
} from '../../contracts';
import { EnvelopeValidationHandler } from './envelope-validation.handler';
import { InvalidEnvelopeException } from '../exceptions/invalid-envelope.exception';

describe('EnvelopeValidationHandler', () => {
  const handler = new EnvelopeValidationHandler();
  const makeEnvelope = () =>
    buildEnvelope(
      orderConfirmed,
      {
        audiences: {
          [Audience.Merchant]: {
            data: { orderNumber: 'A-1' },
            recipients: {
              email: [{ to: 'shop@example.com', locale: Locale.En }],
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
      'undeclared channel',
      (e) => {
        e.audiences[Audience.Merchant]!.recipients.sms = [];
      },
      `Audience ${Audience.Merchant} of order_confirmed does not use sms`,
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
      envelope.audiences[Audience.Merchant]!.attachments = [
        {
          content: Buffer.alloc(ATTACHMENTS_MAX_TOTAL_BYTES - 1).toString(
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
            `Audience ${Audience.Merchant} of order_confirmed: attachments exceed ${ATTACHMENTS_MAX_TOTAL_BYTES} bytes`,
          ),
        );
      else expect(handler.validateEnvelope(envelope)).toBeUndefined();
    },
  );
  it('rejects an undeclared audience using the resolved definition', () => {
    const definition: NotificationDefinition = {
      ...orderConfirmed,
      audiences: {},
    };
    jest
      .spyOn(contracts, 'byKey')
      .mockReturnValue(definition as unknown as typeof orderConfirmed);
    expect(() => handler.validateEnvelope(makeEnvelope())).toThrow(
      new InvalidEnvelopeException(
        `Audience ${Audience.Merchant} is not declared by order_confirmed`,
      ),
    );
  });
});
