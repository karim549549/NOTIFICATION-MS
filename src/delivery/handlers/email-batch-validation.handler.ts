import { Injectable } from '@nestjs/common';
import { BaseValidationHandler } from '../../common/handlers/base-validation.handler';
import { AppConfig } from '../../config/configuration';
import { BatchRejectedException } from '../exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { EmailBatchValidationRequest } from '../interfaces/email-batch-validation-request.interface';

@Injectable()
export class EmailBatchValidationHandler extends BaseValidationHandler {
  validateBatch(request: EmailBatchValidationRequest): void {
    this.ensureConfigured(request.settings);
    this.ensureTemplate(request);
    this.ensureRequestFits(request);
  }

  private ensureConfigured({ apiKey, fromEmail }: AppConfig['sendgrid']): void {
    if (!apiKey || !fromEmail) {
      throw new Error('SendGrid is not configured: API key and from address');
    }
  }

  private ensureTemplate({
    templateId,
    message,
  }: EmailBatchValidationRequest): void {
    if (!templateId) {
      throw new PermanentDeliveryException(
        `No SendGrid template for ${message.notificationKey}, ${message.audience}, ${message.locale}`,
      );
    }
  }

  private ensureRequestFits({
    mail,
    templateId,
    settings,
  }: EmailBatchValidationRequest): void {
    const bytes = Buffer.byteLength(JSON.stringify(mail));
    if (bytes <= settings.maxRequestBytes) return;

    this.logger.warn('SendGrid request is too large', { templateId, bytes });
    throw new BatchRejectedException(
      `SendGrid request is too large (${bytes} bytes)`,
    );
  }
}
