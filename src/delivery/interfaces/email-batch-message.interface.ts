import {
  Audience,
  EmailAttachment,
  EmailLocale,
  NotificationKey,
} from '../../contracts';
import { EmailData } from '../../notifications/interfaces/notification-payloads.interface';
import { OutboundRecipient } from './outbound-recipient.interface';

export interface EmailBatchMessage {
  batchId: string;
  notificationKey: NotificationKey;
  audience: Audience;
  locale: EmailLocale;
  data: EmailData;
  attachments?: EmailAttachment[];
  recipients: OutboundRecipient[];
}
