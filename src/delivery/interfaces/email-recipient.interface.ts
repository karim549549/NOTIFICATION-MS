import { EmailAddress, EmailLocale } from '../../contracts';

export interface EmailRecipient {
  address: string;
  name?: string;
  locale: EmailLocale;
  cc?: EmailAddress[];
  bcc?: EmailAddress[];
  personalization?: Record<string, unknown>;
  sendAt?: Date;
}
