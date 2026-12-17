import { EmailBatchMessage } from '../interfaces/email-batch-message.interface';
import { EmailSendResult } from '../interfaces/email-send-result.interface';

export abstract class EmailTransport {
  abstract send(message: EmailBatchMessage): Promise<EmailSendResult>;
}
