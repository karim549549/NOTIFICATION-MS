import { Audience, Attachment, NotificationKey } from '../../contracts';
import { NotificationData } from './notification-payloads.interface';

export interface CreateNotificationRequestInput {
  messageId: string;
  audience: Audience;
  key: NotificationKey;
  data: NotificationData;
  attachments: Attachment[] | null;
  priority: number;
  occurredAt: Date;
}
