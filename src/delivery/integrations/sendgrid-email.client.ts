import {
  byKey,
  emailTemplateId,
  NotificationDefinition,
} from '../../contracts';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail, { MailDataRequired } from '@sendgrid/mail';
import { AppConfig } from '../../config/configuration';
import { BatchRejectedException } from '../exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { EmailBatchValidationHandler } from '../handlers/email-batch-validation.handler';
import { EmailBatchMessage } from '../interfaces/email-batch-message.interface';
import { EmailSendResult } from '../interfaces/email-send-result.interface';
import { EmailTransport } from './email-transport';

@Injectable()
export class SendgridEmailClient extends EmailTransport {
  private readonly logger = new Logger(SendgridEmailClient.name);
  private readonly settings: AppConfig['sendgrid'];

  constructor(
    config: ConfigService,
    private readonly validationHandler: EmailBatchValidationHandler,
  ) {
    super();
    this.settings = config.getOrThrow<AppConfig['sendgrid']>('sendgrid');
    if (this.settings.apiKey) sgMail.setApiKey(this.settings.apiKey);
    sgMail.setTimeout(this.settings.timeoutMs);
  }

  async send(message: EmailBatchMessage): Promise<EmailSendResult> {
    const definition: NotificationDefinition | undefined = byKey(
      message.notificationKey,
    );
    const templateId =
      definition &&
      emailTemplateId(definition, message.audience, message.locale);

    const mail: MailDataRequired = {
      from: this.settings.fromEmail ?? '',
      templateId: templateId ?? '',
      personalizations: message.recipients.map((recipient) => ({
        to: [{ email: recipient.address, name: recipient.name }],
        cc: this.toAddresses(recipient.cc),
        bcc: this.toAddresses(recipient.bcc),
        dynamicTemplateData: { ...message.data, ...recipient.personalization },
      })),
      categories: [message.notificationKey],
      customArgs: { batchId: message.batchId },
      attachments: message.attachments,
    };
    this.validationHandler.validateBatch({
      settings: this.settings,
      message,
      templateId,
      mail,
    });

    try {
      const [response] = await sgMail.send(mail);
      const providerId: unknown = response.headers['x-message-id'];
      return {
        providerMessageId: typeof providerId === 'string' ? providerId : '',
      };
    } catch (error) {
      throw this.toDeliveryError(error, mail.templateId);
    }
  }

  private withoutResponse(error: unknown): Error {
    if (!(error instanceof Error)) return new Error('Unknown SendGrid error');
    const safe = new Error(error.message);
    safe.stack = error.stack;
    return safe;
  }

  private toAddresses(
    addresses: EmailBatchMessage['recipients'][number]['cc'],
  ): { email: string; name?: string }[] | undefined {
    return addresses?.map(({ address, name }) => ({ email: address, name }));
  }

  private toDeliveryError(
    error: unknown,
    templateId: string | undefined,
  ): Error {
    const status =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'number'
        ? error.code
        : undefined;

    const cause = this.withoutResponse(error);
    if (status === 401 || status === 403) {
      this.logger.error('SendGrid rejected our credentials', cause, { status });
    } else {
      this.logger.warn('SendGrid send failed', cause, { templateId, status });
    }

    if (status === 400 || status === 413) {
      return new BatchRejectedException(
        `SendGrid rejected the batch (status ${status})`,
      );
    }

    const permanent =
      status !== undefined &&
      status >= 400 &&
      status < 500 &&
      status !== 408 &&
      status !== 429;

    return permanent
      ? new PermanentDeliveryException(
          `SendGrid rejected the batch (status ${status})`,
        )
      : new Error(
          `SendGrid failed temporarily (status ${status ?? 'unknown'})`,
        );
  }
}
