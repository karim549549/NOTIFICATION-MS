import { Channel } from '../../contracts';
import { DeliveryRecipient } from './delivery-recipient.interface';

export interface EnqueueRequest {
  requestId: string;
  channel: Channel;
  priority: number;
  recipients: readonly DeliveryRecipient[];
  sendAt?: Date;
  sandbox: boolean;
}
