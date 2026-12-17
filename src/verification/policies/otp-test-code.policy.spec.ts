import { OtpTestCodePolicy } from './otp-test-code.policy';
describe('OtpTestCodePolicy', () => {
  const settings = {
    environment: 'test',
    allowUatTesting: false,
    correctCode: '1111',
    incorrectCode: '2222',
    expiredCode: '3333',
    alreadyVerifiedCode: '4444',
  };
  it.each(['PROD', 'production', 'UAT'])(
    'disables test codes in %s',
    (environment) => {
      expect(
        new OtpTestCodePolicy().decide({
          ...settings,
          environment,
          code: '1111',
        }),
      ).toEqual({ outcome: 'none' });
    },
  );
  it.each([
    ['1111', true, undefined, 'WhatsApp OTP verified successfully'],
    ['2222', false, 'INVALID_OTP', 'Invalid OTP. Please check and try again.'],
    [
      '3333',
      false,
      'OTP_EXPIRED',
      'OTP not found or expired. Please request a new OTP.',
    ],
    [
      '4444',
      false,
      'ALREADY_VERIFIED',
      'This number has already been verified.',
    ],
  ] as const)('maps test code %s', (code, isValid, errorCode, message) => {
    expect(new OtpTestCodePolicy().decide({ ...settings, code })).toEqual({
      outcome: 'matched',
      response: { isValid, message, ...(errorCode ? { errorCode } : {}) },
    });
  });
  it('allows explicitly enabled UAT and ignores unmatched codes', () => {
    const policy = new OtpTestCodePolicy();
    expect(
      policy.decide({
        ...settings,
        environment: 'UAT',
        allowUatTesting: true,
        code: '1111',
      }),
    ).toEqual({
      outcome: 'matched',
      response: {
        isValid: true,
        message: 'WhatsApp OTP verified successfully',
      },
    });
    expect(policy.decide({ ...settings, code: '9999' })).toEqual({
      outcome: 'none',
    });
  });
});
