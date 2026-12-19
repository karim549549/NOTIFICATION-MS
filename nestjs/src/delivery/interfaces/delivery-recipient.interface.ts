import { Address, Locale } from '../../contracts';

export interface DeliveryRecipient {
  address: string;
  locale: Locale;
  cc?: Address[];
  bcc?: Address[];
  personalization?: Record<string, unknown>;
  sendAt?: Date;
}
