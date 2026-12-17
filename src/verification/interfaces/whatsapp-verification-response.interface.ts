import { z } from 'zod';
import { WhatsAppVerificationPayloadSchema } from '../dto/otp.dto';

export type WhatsAppVerificationResponse = z.infer<
  typeof WhatsAppVerificationPayloadSchema
>;
