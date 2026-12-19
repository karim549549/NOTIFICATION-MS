import { Channel, Locale } from '../../contracts';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { OutboundRecipient } from './outbound-recipient.interface';

export interface NewOutboundBatch {
  requestId: string;
  channel: Channel;
  locale: Locale;
  priority: number;
  recipients: OutboundRecipient[];
  nextAttemptAt?: Date;
  status?: DeliveryStatus;
}
