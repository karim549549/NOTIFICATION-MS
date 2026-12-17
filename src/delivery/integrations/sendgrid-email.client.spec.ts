import { Audience, byKey, EmailLocale, emailTemplateId } from '../../contracts';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';
import { AppConfig } from '../../config/configuration';
import { BatchRejectedException } from '../exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { EmailBatchValidationHandler } from '../handlers/email-batch-validation.handler';
import { EmailBatchMessage } from '../interfaces/email-batch-message.interface';
import { SendgridEmailClient } from './sendgrid-email.client';

jest.mock('../../contracts', () => ({
  ...jest.requireActual<typeof import('../../contracts')>('../../contracts'),
  byKey: jest.fn(),
  emailTemplateId: jest.fn(),
}));

describe('SendgridEmailClient', () => {
  let send: jest.SpiedFunction<typeof sgMail.send>;
  const lookup = jest.mocked(byKey);
  const template = jest.mocked(emailTemplateId);
  const definition = jest
    .requireActual<typeof import('../../contracts')>('../../contracts')
    .byKey('event_cancelled');
  const settings: AppConfig['sendgrid'] = {
    apiKey: 'SG.dummy',
    fromEmail: 'sender@example.test',
    maxAddressesPerBatch: 1000,
    maxRequestBytes: 30 * 1024 * 1024,
    timeoutMs: 60000,
  };
  const create = (overrides: Partial<AppConfig['sendgrid']> = {}) =>
    new SendgridEmailClient(
      new ConfigService({ sendgrid: { ...settings, ...overrides } }),
      new EmailBatchValidationHandler(),
    );
  const message = (): EmailBatchMessage => ({
    batchId: 'batch',
    notificationKey: 'event_cancelled',
    audience: Audience.Company,
    locale: EmailLocale.En,
    data: {
      eventTitle: { en: 'Shared', ar: '\u0645\u0634\u062a\u0631\u0643' },
      eventLocation: { en: 'Venue', ar: '\u0645\u0643\u0627\u0646' },
      startDate: '2026-12-13',
      link: 'https://example.test',
    },
    recipients: [
      {
        address: 'one@example.test',
        name: 'One',
        cc: [{ address: 'cc@example.test', name: 'CC' }],
        bcc: [{ address: 'bcc@example.test' }],
        personalization: { startDate: 'Personal' },
      },
      { address: 'two@example.test' },
    ],
    attachments: [{ filename: 'hello.txt', content: 'aGVsbG8=' }],
  });
  let warn: jest.SpyInstance;
  let logError: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(sgMail, 'setApiKey').mockImplementation(() => undefined);
    jest.spyOn(sgMail, 'setTimeout').mockImplementation(() => undefined);
    send = jest.spyOn(sgMail, 'send');
    lookup.mockReturnValue(definition);
    template.mockReturnValue('d-template');
    send.mockResolvedValue([
      { statusCode: 202, body: {}, headers: { 'x-message-id': 'provider-id' } },
      {},
    ]);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    logError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('sets the configured API key and timeout once', () => {
    create({ timeoutMs: 1234 });
    expect(sgMail.setApiKey).toHaveBeenCalledTimes(1);
    expect(sgMail.setApiKey).toHaveBeenCalledWith('SG.dummy');
    expect(sgMail.setTimeout).toHaveBeenCalledWith(1234);
  });

  it.each([
    { apiKey: undefined },
    { apiKey: '' },
    { fromEmail: undefined },
    { fromEmail: '' },
  ])(
    'fails temporarily before sending when configuration is missing: %j',
    async (overrides) => {
      await expect(create(overrides).send(message())).rejects.toEqual(
        new Error('SendGrid is not configured: API key and from address'),
      );
      expect(send).not.toHaveBeenCalled();
      if ('apiKey' in overrides)
        expect(sgMail.setApiKey).not.toHaveBeenCalled();
    },
  );

  it('maps recipients, personalization, attachments and tracing arguments exactly', async () => {
    const input = message();
    await expect(create().send(input)).resolves.toEqual({
      providerMessageId: 'provider-id',
    });
    expect(lookup).toHaveBeenCalledWith('event_cancelled');
    expect(template).toHaveBeenCalledWith(
      definition,
      Audience.Company,
      EmailLocale.En,
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      from: 'sender@example.test',
      templateId: 'd-template',
      personalizations: [
        {
          to: [{ email: 'one@example.test', name: 'One' }],
          cc: [{ email: 'cc@example.test', name: 'CC' }],
          bcc: [{ email: 'bcc@example.test', name: undefined }],
          dynamicTemplateData: { ...input.data, startDate: 'Personal' },
        },
        {
          to: [{ email: 'two@example.test', name: undefined }],
          cc: undefined,
          bcc: undefined,
          dynamicTemplateData: input.data,
        },
      ],
      categories: ['event_cancelled'],
      customArgs: { batchId: 'batch' },
      attachments: input.attachments,
    });
    expect(input.data).toHaveProperty('startDate', '2026-12-13');
  });

  it.each([undefined, 42, ['id']])(
    'uses an empty provider id for a non-string header %j',
    async (header) => {
      send.mockResolvedValue([
        { statusCode: 202, body: {}, headers: { 'x-message-id': header } },
        {},
      ]);
      await expect(create().send(message())).resolves.toEqual({
        providerMessageId: '',
      });
    },
  );

  it.each(['definition', 'template'])(
    'fails permanently when the %s is absent',
    async (missing) => {
      if (missing === 'definition') lookup.mockReturnValue(undefined);
      else template.mockReturnValue(undefined);
      await expect(create().send(message())).rejects.toThrow(
        PermanentDeliveryException,
      );
      expect(send).not.toHaveBeenCalled();
      if (missing === 'definition') expect(template).not.toHaveBeenCalled();
    },
  );

  it('counts UTF-8 request bytes including attachments and allows the exact boundary', async () => {
    const input = message();
    input.data = { ...input.data, startDate: '\u0645\u0631\u062d\u0628\u0627' };
    await create().send(input);
    const bytes = Buffer.byteLength(JSON.stringify(send.mock.calls[0][0]));
    send.mockClear();
    await expect(
      create({ maxRequestBytes: bytes }).send(input),
    ).resolves.toEqual({ providerMessageId: 'provider-id' });
    expect(send).toHaveBeenCalledTimes(1);
    send.mockClear();
    await expect(
      create({ maxRequestBytes: bytes - 1 }).send(input),
    ).rejects.toEqual(
      new BatchRejectedException(
        `SendGrid request is too large (${bytes} bytes)`,
      ),
    );
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('SendGrid request is too large', {
      templateId: 'd-template',
      bytes,
    });
  });

  it.each([
    [400, BatchRejectedException],
    [413, BatchRejectedException],
    [401, PermanentDeliveryException],
    [403, PermanentDeliveryException],
    [404, PermanentDeliveryException],
    [409, PermanentDeliveryException],
    [499, PermanentDeliveryException],
    [408, Error],
    [429, Error],
    [500, Error],
    [502, Error],
    [503, Error],
    [599, Error],
    [302, Error],
  ])(
    'maps status %i to %p (401/403 permanent is current behaviour)',
    async (code, Exception) => {
      const upstream = Object.assign(new Error('provider failure'), {
        code,
        response: { body: 'private recipient details' },
      });
      send.mockRejectedValue(upstream);
      const result = create().send(message());
      await expect(result).rejects.toBeInstanceOf(Exception);
      await expect(result).rejects.toMatchObject({
        name: Exception.name,
        message:
          code === 400 ||
          code === 413 ||
          Exception === PermanentDeliveryException
            ? `SendGrid rejected the batch (status ${code})`
            : `SendGrid failed temporarily (status ${code})`,
      });
      const logger = code === 401 || code === 403 ? logError : warn;
      const safe = logger.mock.calls[0][1] as Error;
      expect(safe).toBeInstanceOf(Error);
      expect(safe).not.toBe(upstream);
      expect(safe.message).toBe(upstream.message);
      expect(safe.stack).toBe(upstream.stack);
      expect(safe).not.toHaveProperty('response');
      if (code === 401 || code === 403) {
        expect(logger).toHaveBeenCalledWith(
          'SendGrid rejected our credentials',
          safe,
          { status: code },
        );
        expect(warn).not.toHaveBeenCalled();
      } else {
        expect(logger).toHaveBeenCalledWith('SendGrid send failed', safe, {
          templateId: 'd-template',
          status: code,
        });
        expect(logError).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    new Error('network down'),
    null,
    'offline',
    { code: '400' },
    { code: undefined },
  ])(
    'treats unknown/network failure %j as retryable',
    async (error: unknown) => {
      send.mockRejectedValue(error);
      const result = create().send(message());
      await expect(result).rejects.toEqual(
        new Error('SendGrid failed temporarily (status unknown)'),
      );
      await expect(result).rejects.not.toBeInstanceOf(
        PermanentDeliveryException,
      );
      expect(warn.mock.calls[0][1]).toMatchObject({
        message:
          error instanceof Error ? error.message : 'Unknown SendGrid error',
      });
    },
  );
});
