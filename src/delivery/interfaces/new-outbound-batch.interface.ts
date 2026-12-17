import { EmailLocale } from '../../contracts';
import { DeliveryChannel } from '../enums/delivery-channel.enum';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { OutboundRecipient } from './outbound-recipient.interface';

export interface NewOutboundBatch {
  requestId: string;
  channel: DeliveryChannel;
  locale: EmailLocale;
  priority: number;
  recipients: OutboundRecipient[];
  nextAttemptAt?: Date;
  status?: DeliveryStatus;
}
