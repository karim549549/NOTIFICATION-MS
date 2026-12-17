import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { OtpErrorCode } from '../enums/otp-error-code.enum';

export const SendWhatsAppOtpSchema = z.object({
  phoneNumber: z.string().min(1),
  userId: z.string().min(1),
  language: z.enum(['en', 'ar']).default('en'),
});
export class SendWhatsAppOtpDto extends createZodDto(SendWhatsAppOtpSchema) {}

export const VerifyWhatsAppOtpSchema = SendWhatsAppOtpSchema.omit({
  language: true,
}).extend({
  otp: z.string().regex(/^\d{4}$/, 'OTP must be exactly 4 digits'),
});
export class VerifyWhatsAppOtpDto extends createZodDto(
  VerifyWhatsAppOtpSchema,
) {}

export const WhatsAppOtpPayloadSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  messageId: z.string(),
  data: z.object({
    messageId: z.string(),
    status: z.string(),
    recipient: z.string(),
    timeCreated: z.iso.datetime(),
  }),
});

export const WhatsAppVerificationPayloadSchema = z.object({
  isValid: z.boolean(),
  message: z.string(),
  errorCode: z.enum(OtpErrorCode).optional(),
});

export const SendWhatsAppOtpResponseSchema = z.object({
  statusCode: z.number().int(),
  timestamp: z.iso.datetime(),
  data: WhatsAppOtpPayloadSchema,
});
export class SendWhatsAppOtpResponseDto extends createZodDto(
  SendWhatsAppOtpResponseSchema,
  { codec: true },
) {}

export const VerifyWhatsAppOtpResponseSchema =
  SendWhatsAppOtpResponseSchema.extend({
    data: WhatsAppVerificationPayloadSchema,
  });
export class VerifyWhatsAppOtpResponseDto extends createZodDto(
  VerifyWhatsAppOtpResponseSchema,
  { codec: true },
) {}
