import { MailDataRequired } from '@sendgrid/mail';
import { AppConfig } from '../../config/configuration';
import { EmailBatchMessage } from './email-batch-message.interface';

export interface EmailBatchValidationRequest {
  settings: AppConfig['sendgrid'];
  message: EmailBatchMessage;
  templateId: string | undefined;
  mail: MailDataRequired;
}
