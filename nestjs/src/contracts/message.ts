import { Channel, Locale } from './enums';

export const ATTACHMENTS_MAX_TOTAL_BYTES = 20 * 1024 * 1024;

export type Address = {
  address: string;
  name?: string;
};

export type Attachment = {
  content: string;
  filename: string;
  type?: string;
};

export type Recipient = {
  to: string;
  locale: Locale;
  cc?: string[];
  bcc?: string[];
  data?: Record<string, unknown>;
  sendAt?: string;
};

export type AudienceMessage = {
  data: Record<string, unknown>;
  recipients: Partial<Record<Channel, Recipient[]>>;
  attachments?: Attachment[];
  sendAt?: string;
};
