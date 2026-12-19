import { Audience, Locale } from '../../contracts';
import { z } from 'zod';

const sendAtSchema = z.iso.datetime({ offset: true });

const attachmentSchema = z.object({
  content: z.string().min(1),
  filename: z.string().min(1),
  type: z.string().min(1).optional(),
});

const recipientSchema = z.object({
  to: z.string().min(1),
  locale: z.enum(Locale),
  data: z.record(z.string(), z.unknown()).optional(),
  sendAt: sendAtSchema.optional(),
});

const emailRecipientSchema = recipientSchema.extend({
  to: z.email(),
  cc: z.array(z.email()).optional(),
  bcc: z.array(z.email()).optional(),
});

const audienceSchema = z.object({
  data: z.record(z.string(), z.unknown()),
  recipients: z.strictObject({
    email: z.array(emailRecipientSchema).optional(),
    sms: z.array(recipientSchema).optional(),
    whatsapp: z.array(recipientSchema).optional(),
    push: z.array(recipientSchema).optional(),
  }),
  attachments: z.array(attachmentSchema).optional(),
  sendAt: sendAtSchema.optional(),
});

export const envelopeSchema = z.object({
  messageId: z.string().min(1),
  key: z.string().min(1),
  occurredAt: z.string().min(1),
  settings: z.object({ priority: z.number(), sandbox: z.boolean() }),
  audiences: z.partialRecord(z.enum(Audience), audienceSchema),
});
