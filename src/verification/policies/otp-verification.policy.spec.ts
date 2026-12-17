import { OtpVerificationPolicy } from './otp-verification.policy';
describe('OtpVerificationPolicy', () => {
  it.each([
    [
      undefined,
      'user',
      undefined,
      '9876',
      'expired',
      'OTP_EXPIRED',
      'OTP not found or expired. Please request a new OTP.',
    ],
    [
      '9876',
      'other',
      undefined,
      '9876',
      'user_mismatch',
      'USER_MISMATCH',
      'Invalid verification request.',
    ],
    [
      '9876',
      'user',
      undefined,
      '5555',
      'invalid',
      'INVALID_OTP',
      'Invalid OTP. Please check and try again.',
    ],
    [
      '9876',
      'user',
      1,
      '5555',
      'invalid',
      'INVALID_OTP',
      'Invalid OTP. Please check and try again.',
    ],
    [
      '9876',
      'user',
      2,
      '5555',
      'exhausted',
      'MAX_ATTEMPTS_EXCEEDED',
      'Too many incorrect attempts. Please request a new OTP.',
    ],
    [
      '9876',
      'user',
      2,
      '9876',
      'valid',
      undefined,
      'WhatsApp OTP verified successfully',
    ],
  ] as const)(
    'code %s user %s attempts %s otp %s',
    (code, userId, attempts, otp, outcome, errorCode, message) => {
      expect(
        new OtpVerificationPolicy().decide(
          { phoneNumber: '201234567890', userId: 'user', otp },
          { code, userId, attempts },
        ),
      ).toEqual({
        outcome,
        ...(outcome === 'invalid' ? { attempts: (attempts ?? 0) + 1 } : {}),
        response: {
          isValid: outcome === 'valid',
          message,
          ...(errorCode ? { errorCode } : {}),
        },
      });
    },
  );
});
