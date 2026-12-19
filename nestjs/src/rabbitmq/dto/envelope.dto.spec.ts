import {
  Audience,
  Locale,
  buildEnvelope,
  orderConfirmed,
} from '../../contracts';
import { envelopeSchema } from './envelope.dto';
describe('envelopeSchema', () => {
  const envelope = buildEnvelope(
    orderConfirmed,
    {
      audiences: {
        [Audience.Customer]: { data: {}, recipients: {} },
      },
    },
    { messageId: 'message', occurredAt: '2026-12-13T10:00:00Z' },
  );
  it('accepts a contract envelope and preserves its contents', () => {
    expect(envelopeSchema.parse(envelope)).toEqual(envelope);
  });
  it.each([
    { settings: { priority: '600', sandbox: false } },
    { settings: { priority: 600 } },
    { audiences: { unknown: {} } },
    { audiences: { [Audience.Customer]: {} } },
    {
      audiences: {
        [Audience.Customer]: { data: {}, recipients: { fax: [] } },
      },
    },
  ])('rejects malformed queue fields %j', (changes) =>
    expect(envelopeSchema.safeParse({ ...envelope, ...changes }).success).toBe(
      false,
    ),
  );

  const recipient = { to: 'user@example.com', locale: Locale.En };
  const message = {
    data: { link: 'link' },
    recipients: {
      email: [
        { ...recipient, cc: ['cc@example.com'], bcc: ['bcc@example.com'] },
      ],
      sms: [{ to: '+10000000000', locale: Locale.En }],
    },
    attachments: [{ content: 'aGk=', filename: 'hi.txt', type: 'text/plain' }],
    sendAt: '2026-12-15T10:00:00Z',
  };
  const withMessage = (value: unknown) => ({
    ...envelope,
    audiences: { [Audience.Customer]: value },
  });
  it('preserves data, channel recipients, attachments and scheduling', () => {
    expect(envelopeSchema.parse(withMessage(message))).toEqual(
      withMessage(message),
    );
  });
  it.each([
    { sendAt: 'tomorrow' },
    { attachments: [{ content: '', filename: 'file' }] },
    { attachments: [{ content: 'aGk=', filename: '' }] },
    { recipients: { email: [{ ...recipient, to: 'bad' }] } },
    { recipients: { email: [{ ...recipient, cc: ['bad'] }] } },
    { recipients: { email: [{ ...recipient, locale: 'other' }] } },
    { recipients: { sms: [{ to: '', locale: Locale.En }] } },
    { data: null },
    { recipients: null },
  ])('rejects malformed audience fields %j', (changes) => {
    expect(
      envelopeSchema.safeParse(withMessage({ ...message, ...changes })).success,
    ).toBe(false);
  });
  it.each([
    { messageId: '' },
    { key: '' },
    { occurredAt: '' },
    { settings: { priority: 1, sandbox: 'false' } },
  ])('rejects malformed envelope fields %j', (changes) => {
    expect(envelopeSchema.safeParse({ ...envelope, ...changes }).success).toBe(
      false,
    );
  });
});
