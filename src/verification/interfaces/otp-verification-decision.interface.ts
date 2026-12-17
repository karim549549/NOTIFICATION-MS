import { WhatsAppVerificationResponse } from './whatsapp-verification-response.interface';

export type OtpVerificationDecision = (
  | { outcome: 'valid' | 'expired' | 'user_mismatch' | 'exhausted' }
  | { outcome: 'invalid'; attempts: number }
) & { response: WhatsAppVerificationResponse };
