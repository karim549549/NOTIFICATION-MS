import { Address } from '../../contracts';

export interface OutboundRecipient {
  address: string;
  cc?: Address[];
  bcc?: Address[];
  personalization?: Record<string, unknown>;
}
