import { WhatsAppVerificationResponse } from './whatsapp-verification-response.interface';

export type OtpTestCodeDecision =
  | { outcome: 'matched'; response: WhatsAppVerificationResponse }
  | { outcome: 'none' };
