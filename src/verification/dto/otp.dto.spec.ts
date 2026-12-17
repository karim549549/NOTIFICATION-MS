import {
  SendWhatsAppOtpSchema,
  VerifyWhatsAppOtpSchema,
  SendWhatsAppOtpResponseSchema,
  VerifyWhatsAppOtpResponseSchema,
} from './otp.dto';
describe('OTP schemas', () => {
  const input = { phoneNumber: '201234567890', userId: 'user' };
  it('defaults language and strips unknown properties', () => {
    expect(SendWhatsAppOtpSchema.parse({ ...input, ignored: 1 })).toEqual({
      ...input,
      language: 'en',
    });
  });
  it.each(['en', 'ar'])('accepts language %s', (language) => {
    expect(SendWhatsAppOtpSchema.parse({ ...input, language })).toEqual({
      ...input,
      language,
    });
  });
  it.each([
    { phoneNumber: '' },
    { phoneNumber: 123 },
    { userId: '' },
    { userId: null },
    { language: 'fr' },
  ])('rejects send input %j', (change) => {
    expect(
      SendWhatsAppOtpSchema.safeParse({ ...input, ...change }).success,
    ).toBe(false);
  });
  it.each(['123', '12345', 'abcd', '12 4', '????'])(
    'rejects invalid OTP %s',
    (otp) => {
      expect(VerifyWhatsAppOtpSchema.safeParse({ ...input, otp }).success).toBe(
        false,
      );
    },
  );
  it('accepts exactly four ASCII digits including leading zero', () => {
    expect(
      VerifyWhatsAppOtpSchema.parse({ ...input, otp: '0123', language: 'ar' }),
    ).toEqual({ ...input, otp: '0123' });
  });
  it('validates response envelopes and payloads', () => {
    const base = { statusCode: 200, timestamp: '2026-01-01T00:00:00.000Z' };
    const data = {
      success: true,
      message: 'sent',
      messageId: 'id',
      data: {
        messageId: 'id',
        status: 'queued',
        recipient: '+201234567890',
        timeCreated: base.timestamp,
      },
    };
    expect(SendWhatsAppOtpResponseSchema.parse({ ...base, data })).toEqual({
      ...base,
      data,
    });
    expect(
      SendWhatsAppOtpResponseSchema.safeParse({
        ...base,
        data: { ...data, data: { ...data.data, timeCreated: 'invalid' } },
      }).success,
    ).toBe(false);
    for (const errorCode of [
      undefined,
      'INVALID_OTP',
      'OTP_EXPIRED',
      'USER_MISMATCH',
      'MAX_ATTEMPTS_EXCEEDED',
      'ALREADY_VERIFIED',
    ]) {
      const result = {
        ...base,
        data: {
          isValid: false,
          message: 'invalid',
          ...(errorCode ? { errorCode } : {}),
        },
      };
      expect(VerifyWhatsAppOtpResponseSchema.parse(result)).toEqual(result);
    }
    expect(
      VerifyWhatsAppOtpResponseSchema.safeParse({
        ...base,
        data: { isValid: false, message: 'invalid', errorCode: 'UNKNOWN' },
      }).success,
    ).toBe(false);
    expect(
      VerifyWhatsAppOtpResponseSchema.safeParse({
        ...base,
        statusCode: 200.5,
        data: { isValid: true, message: 'ok' },
      }).success,
    ).toBe(false);
  });
});
