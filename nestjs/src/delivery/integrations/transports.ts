import { Audience, Attachment, Locale, NotificationKey } from '../../contracts';
import { NotificationData } from '../../notifications/interfaces/notification-payloads.interface';
import { OutboundRecipient } from '../interfaces/outbound-recipient.interface';
import { SendResult } from '../interfaces/send-result.interface';

export interface OutboundMessage {
  batchId: string;
  notificationKey: NotificationKey;
  audience: Audience;
  locale: Locale;
  data: NotificationData;
  attachments?: Attachment[];
  recipients: OutboundRecipient[];
}

export abstract class ChannelTransport {
  abstract readonly maxRecipientsPerBatch: number;

  abstract send(message: OutboundMessage): Promise<SendResult>;
}

export abstract class EmailTransport extends ChannelTransport {}

export abstract class SmsTransport extends ChannelTransport {}

export abstract class WhatsappTransport extends ChannelTransport {}

export abstract class PushTransport extends ChannelTransport {}
