import { EmailLocale } from './enums';

export const EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES = 20 * 1024 * 1024;

export type EmailAddress = {
  address: string;
  name?: string;
};

export type EmailAttachment = {
  content: string;
  filename: string;
  type?: string;
  disposition?: 'inline' | 'attachment';
  contentId?: string;
};

export type EmailPersonalization = {
  to: string;
  cc?: string[];
  bcc?: string[];
  data: { locale: EmailLocale; [key: string]: unknown };
  sendAt?: string;
};

export type EmailDelivery = {
  personalizations: EmailPersonalization[];
  data: Record<string, unknown>;
  attachments?: EmailAttachment[];
  sendAt?: string;
};
