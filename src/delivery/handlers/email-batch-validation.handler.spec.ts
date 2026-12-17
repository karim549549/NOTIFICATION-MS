import { Audience, EmailLocale } from '../../contracts';
import { Logger } from '@nestjs/common';
import { BatchRejectedException } from '../exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { EmailBatchValidationRequest } from '../interfaces/email-batch-validation-request.interface';
import { EmailBatchValidationHandler } from './email-batch-validation.handler';

describe('EmailBatchValidationHandler', () => {
  const handler = new EmailBatchValidationHandler();
  const mail = {
    from: 'sender@example.test',
    templateId: 'd-template',
    personalizations: [{ to: [{ email: 'one@example.test' }] }],
  };
  const bytes = Buffer.byteLength(JSON.stringify(mail));
  const request = (
    overrides: Partial<EmailBatchValidationRequest> = {},
    settings: Partial<EmailBatchValidationRequest['settings']> = {},
  ): EmailBatchValidationRequest => ({
    settings: {
      apiKey: 'SG.dummy',
      fromEmail: 'sender@example.test',
      maxAddressesPerBatch: 1000,
      maxRequestBytes: bytes,
      timeoutMs: 60000,
      ...settings,
    },
    message: {
      batchId: 'batch',
      notificationKey: 'event_cancelled',
      audience: Audience.Company,
      locale: EmailLocale.En,
      data: {} as EmailBatchValidationRequest['message']['data'],
      recipients: [{ address: 'one@example.test' }],
    },
    templateId: 'd-template',
    mail,
    ...overrides,
  });
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('accepts a configured call with a template, at exactly the size limit', () => {
    expect(() => handler.validateBatch(request())).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    { apiKey: undefined },
    { apiKey: '' },
    { fromEmail: undefined },
    { fromEmail: '' },
  ])('fails temporarily when configuration is missing: %j', (settings) => {
    const validate = () => handler.validateBatch(request({}, settings));
    expect(validate).toThrow(
      new Error('SendGrid is not configured: API key and from address'),
    );
    expect(validate).not.toThrow(PermanentDeliveryException);
  });

  it.each([undefined, ''])(
    'fails permanently when the template id is %j',
    (templateId) => {
      const validate = () => handler.validateBatch(request({ templateId }));
      expect(validate).toThrow(PermanentDeliveryException);
      expect(validate).toThrow(
        `No SendGrid template for event_cancelled, ${Audience.Company}, ${EmailLocale.En}`,
      );
    },
  );

  it('rejects the batch one byte over the limit', () => {
    const validate = () =>
      handler.validateBatch(request({}, { maxRequestBytes: bytes - 1 }));
    expect(validate).toThrow(BatchRejectedException);
    expect(warn).toHaveBeenCalledWith('SendGrid request is too large', {
      templateId: 'd-template',
      bytes,
    });
  });
});
