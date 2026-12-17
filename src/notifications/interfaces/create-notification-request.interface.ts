import { Audience, EmailAttachment, NotificationKey } from '../../contracts';
import { EmailData } from './notification-payloads.interface';

export interface CreateNotificationRequestInput {
  messageId: string;
  audience: Audience;
  key: NotificationKey;
  emailData: EmailData;
  emailAttachments: EmailAttachment[] | null;
  priority: number;
  occurredAt: Date;
}
