import { z } from 'zod';
import { WhatsAppOtpPayloadSchema } from '../dto/otp.dto';

export type WhatsAppOtpResponse = z.infer<typeof WhatsAppOtpPayloadSchema>;
