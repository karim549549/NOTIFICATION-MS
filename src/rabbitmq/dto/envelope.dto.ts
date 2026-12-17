import { Audience, EmailLocale } from '../../contracts';
import { z } from 'zod';

const sendAtSchema = z.iso.datetime({ offset: true });

const emailAttachmentSchema = z.object({
  content: z.string().min(1),
  filename: z.string().min(1),
  type: z.string().min(1).optional(),
  disposition: z.enum(['inline', 'attachment']).optional(),
  contentId: z.string().min(1).optional(),
});

const personalizationSchema = z.object({
  to: z.email(),
  cc: z.array(z.email()).optional(),
  bcc: z.array(z.email()).optional(),
  data: z.looseObject({ locale: z.enum(EmailLocale) }),
  sendAt: sendAtSchema.optional(),
});

const emailSchema = z.object({
  personalizations: z.array(personalizationSchema),
  data: z.record(z.string(), z.unknown()),
  attachments: z.array(emailAttachmentSchema).optional(),
  sendAt: sendAtSchema.optional(),
});

const inAppGroupSchema = z.object({
  recipients: z.array(z.string().min(1)).min(1),
  entities: z.record(z.string(), z.string().min(1)),
});

const audienceSchema = z.object({
  inApp: z.object({ groups: z.array(inAppGroupSchema) }),
  email: emailSchema.optional(),
});

export const envelopeSchema = z.object({
  messageId: z.string().min(1),
  key: z.string().min(1),
  occurredAt: z.string().min(1),
  settings: z.object({ priority: z.number(), sandbox: z.boolean() }),
  audiences: z.partialRecord(z.enum(Audience), audienceSchema),
});
