import {
  Audience,
  EmailLocale,
  EntityKind,
  buildEnvelope,
  eventCancelled,
} from '../../contracts';
import { envelopeSchema } from './envelope.dto';
describe('envelopeSchema', () => {
  const envelope = buildEnvelope(
    eventCancelled,
    {
      audiences: {
        [Audience.JobSeeker]: {
          inApp: {
            groups: [
              { recipients: ['u'], entities: { [EntityKind.Event]: 'e' } },
            ],
          },
        },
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
    { audiences: { unknown: { inApp: { groups: [] } } } },
    {
      audiences: {
        [Audience.JobSeeker]: {
          inApp: {
            groups: [{ recipients: [], entities: { [EntityKind.Event]: 'e' } }],
          },
        },
      },
    },
    {
      audiences: {
        [Audience.JobSeeker]: {
          inApp: { groups: [] },
          email: {
            data: {},
            personalizations: [{ to: 'bad', data: { locale: 'en' } }],
          },
        },
      },
    },
  ])('rejects malformed queue fields %j', (changes) =>
    expect(envelopeSchema.safeParse({ ...envelope, ...changes }).success).toBe(
      false,
    ),
  );

  const email = {
    data: { link: 'link' },
    personalizations: [
      {
        to: 'user@example.com',
        cc: ['cc@example.com'],
        bcc: ['bcc@example.com'],
        data: { locale: EmailLocale.En, name: 'User' },
        sendAt: '2026-12-15T10:00:00+03:00',
      },
    ],
    attachments: [
      {
        content: 'aGk=',
        filename: 'hi.txt',
        type: 'text/plain',
        disposition: 'inline',
        contentId: 'image',
      },
    ],
    sendAt: '2026-12-15T10:00:00Z',
  };
  const withEmail = (value: unknown) => ({
    ...envelope,
    audiences: {
      [Audience.JobSeeker]: { inApp: { groups: [] }, email: value },
    },
  });
  it('preserves email fields, localized personalizations, attachments and offset scheduling', () => {
    expect(envelopeSchema.parse(withEmail(email))).toEqual(withEmail(email));
  });
  it.each([
    { sendAt: 'tomorrow' },
    { sendAt: '2026-12-15T10:00:00' },
    { attachments: [{ content: '', filename: 'file' }] },
    { attachments: [{ content: 'aGk=', filename: '' }] },
    { attachments: [{ content: 'aGk=', filename: 'file', type: '' }] },
    {
      attachments: [
        { content: 'aGk=', filename: 'file', disposition: 'other' },
      ],
    },
    { attachments: [{ content: 'aGk=', filename: 'file', contentId: '' }] },
    {
      personalizations: [{ to: 'user@example.com', data: { locale: 'other' } }],
    },
    { personalizations: [{ to: 'user@example.com', data: {} }] },
    {
      personalizations: [
        {
          to: 'user@example.com',
          data: { locale: EmailLocale.En },
          cc: ['bad'],
        },
      ],
    },
    {
      personalizations: [
        {
          to: 'user@example.com',
          data: { locale: EmailLocale.En },
          bcc: ['bad'],
        },
      ],
    },
    {
      personalizations: [
        {
          to: 'user@example.com',
          data: { locale: EmailLocale.En },
          sendAt: 'bad',
        },
      ],
    },
    { data: null },
    { personalizations: null },
  ])('rejects malformed email fields %j', (changes) => {
    expect(
      envelopeSchema.safeParse(withEmail({ ...email, ...changes })).success,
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
  it.each([
    { recipients: [''], entities: { event: 'e' } },
    { recipients: ['u'], entities: { event: '' } },
  ])('rejects empty ids %j', (group) => {
    expect(
      envelopeSchema.safeParse({
        ...envelope,
        audiences: { [Audience.JobSeeker]: { inApp: { groups: [group] } } },
      }).success,
    ).toBe(false);
  });
});
