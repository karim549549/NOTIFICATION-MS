import { EmailAddress } from '../../contracts';

export interface OutboundRecipient {
  address: string;
  name?: string;
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  personalization?: Record<string, unknown>;
}
