import { VerificationValidationHandler } from './verification-validation.handler';
import { WhatsAppInvalidPhoneNumberException } from '../exceptions/verification-exceptions';
describe('VerificationValidationHandler', () => {
  it.each(['validateOtpSend', 'validateOtpVerification'] as const)(
    '%s enforces E.164 digits',
    (method) => {
      const handler = new VerificationValidationHandler();
      for (const phone of ['12345678', '123456789012345'])
        expect(() => handler[method](phone)).not.toThrow();
      for (const phone of [
        '',
        '012345678',
        '1234567',
        '1234567890123456',
        '+201234567890',
        'letters',
      ]) {
        expect(() => handler[method](phone)).toThrow(
          WhatsAppInvalidPhoneNumberException,
        );
        expect(() => handler[method](phone)).toThrow(
          'Phone number must be in international format, like +9665XXXXXXXX',
        );
      }
    },
  );
});
