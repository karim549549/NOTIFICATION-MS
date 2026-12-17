import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RedisService } from '../redis/redis.service';
import { VerificationService } from './verification.service';
import { VerificationValidationHandler } from './handlers/verification-validation.handler';
import { UnifonicWhatsappClient } from './integrations/unifonic-whatsapp.client';
import { OtpVerificationPolicy } from './policies/otp-verification.policy';
import { OtpTestCodePolicy } from './policies/otp-test-code.policy';
import { OtpRateLimitPolicy } from './policies/otp-rate-limit.policy';
import * as Exceptions from './exceptions/verification-exceptions';

describe('Verification', () => {
  const phone = '201234567890';
  let values: Map<string, unknown>;
  let redis: jest.Mocked<Pick<RedisService, 'get' | 'set' | 'delete'>>;
  let client: jest.Mocked<Pick<UnifonicWhatsappClient, 'send'>>;
  let service: VerificationService;
  let settings: Record<string, unknown>;
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-01-01T00:00:00Z'));
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    values = new Map();
    redis = {
      get: jest.fn(async (key: string) => values.get(key)) as jest.Mocked<
        Pick<RedisService, 'get'>
      >['get'],
      set: jest.fn<Promise<void>, [string, unknown, number]>(
        async (key, value) => {
          values.set(key, value);
        },
      ),
      delete: jest.fn(async (key) => {
        values.delete(key);
      }),
    };
    client = {
      send: jest
        .fn()
        .mockResolvedValue({ messageId: 'message', message: 'Queued' }),
    };
    settings = {
      whatsappEnabled: true,
      correctCode: '1111',
      incorrectCode: '2222',
      expiredCode: '3333',
      alreadyVerifiedCode: '4444',
    };
    service = new VerificationService(
      new ConfigService({
        unifonic: settings,
        nodeEnv: 'test',
        allowUatTesting: false,
      }),
      new VerificationValidationHandler(),
      redis as unknown as RedisService,
      client as unknown as UnifonicWhatsappClient,
      new OtpVerificationPolicy(),
      new OtpTestCodePolicy(),
      new OtpRateLimitPolicy(),
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it.each(['+20 (123) 456-7890', '00201234567890', '201234567890'])(
    'normalises %s and stores a four digit code with ten minute expiry',
    async (phoneNumber) => {
      const result = await service.sendWhatsAppOtp({
        phoneNumber,
        userId: 'user',
        language: 'ar',
      });
      const code = values.get(`whatsapp_otp:${phone}`);
      expect(code).toMatch(/^[1-9]\d{3}$/);
      expect(redis.set).toHaveBeenCalledWith(
        `whatsapp_otp:${phone}`,
        code,
        600000,
      );
      expect(redis.set).toHaveBeenCalledWith(
        `whatsapp_otp_user:${phone}`,
        'user',
        600000,
      );
      expect(redis.delete).toHaveBeenCalledWith(
        `whatsapp_otp_attempts:${phone}`,
      );
      expect(client.send).toHaveBeenCalledWith(phone, code, 'ar');
      expect(result).toEqual({
        success: true,
        message: 'WhatsApp OTP sent successfully',
        messageId: 'message',
        data: {
          messageId: 'message',
          status: 'Queued',
          recipient: `+${phone}`,
          timeCreated: '2026-01-01T00:00:00.000Z',
        },
      });
    },
  );
  it('defaults missing language and provider status', async () => {
    client.send.mockResolvedValue({ messageId: 'message' });
    const result = await service.sendWhatsAppOtp({
      phoneNumber: phone,
      userId: 'user',
    } as Parameters<VerificationService['sendWhatsAppOtp']>[0]);
    expect(client.send).toHaveBeenCalledWith(
      phone,
      values.get(`whatsapp_otp:${phone}`),
      'en',
    );
    expect(result.data.status).toBe('Message queued');
  });
  it('simulates disabled sending after storing the code', async () => {
    settings.whatsappEnabled = false;
    const result = await service.sendWhatsAppOtp({
      phoneNumber: phone,
      userId: 'user',
      language: 'en',
    });
    expect(result.messageId).toMatch(/^mock_\d+$/);
    expect(result.data).toEqual({
      messageId: result.messageId,
      status: 'Simulated',
      recipient: `+${phone}`,
      timeCreated: '2026-01-01T00:00:00.000Z',
    });
    expect(client.send).not.toHaveBeenCalled();
    expect(values.get(`whatsapp_otp:${phone}`)).toMatch(/^\d{4}$/);
  });
  it.each([
    '',
    '123',
    '012345678',
    '1234567890123456',
    'letters',
    undefined,
    123,
  ])(
    'rejects invalid phone %s in both flows before cache access',
    async (input) => {
      const phoneNumber = input as string;
      await expect(
        service.sendWhatsAppOtp({
          phoneNumber,
          userId: 'user',
          language: 'en',
        }),
      ).rejects.toBeInstanceOf(Exceptions.WhatsAppInvalidPhoneNumberException);
      await expect(
        service.verifyWhatsAppOtp({ phoneNumber, userId: 'user', otp: '9876' }),
      ).rejects.toBeInstanceOf(Exceptions.WhatsAppInvalidPhoneNumberException);
      expect(redis.get).not.toHaveBeenCalled();
    },
  );
  it.each(['send', 'verify'] as const)(
    'enforces the %s limit and resets expired windows',
    async (operation) => {
      const limit = operation === 'send' ? 3 : 5;
      const run = () =>
        operation === 'send'
          ? service.sendWhatsAppOtp({
              phoneNumber: phone,
              userId: 'user',
              language: 'en',
            })
          : service.verifyWhatsAppOtp({
              phoneNumber: phone,
              userId: 'user',
              otp: '9876',
            });
      for (let index = 0; index < limit; index++) await run();
      await expect(run()).rejects.toBeInstanceOf(
        Exceptions.OtpRateLimitExceededException,
      );
      jest.advanceTimersByTime(60000);
      await run();
      expect(values.get(`whatsapp_otp_rate:${operation}:${phone}`)).toEqual({
        count: 1,
        expiresAt: Date.now() + 60000,
      });
    },
  );
  it('preserves the remaining rate window expiry', async () => {
    values.set(`whatsapp_otp_rate:verify:${phone}`, {
      count: 1,
      expiresAt: Date.now() + 1234,
    });
    await service.verifyWhatsAppOtp({
      phoneNumber: phone,
      userId: 'user',
      otp: '9876',
    });
    expect(redis.set).toHaveBeenCalledWith(
      `whatsapp_otp_rate:verify:${phone}`,
      { count: 2, expiresAt: Date.now() + 1234 },
      1234,
    );
  });
  it.each([
    [undefined, 'user', undefined, '9876', 'OTP_EXPIRED', false],
    ['9876', 'other', undefined, '9876', 'USER_MISMATCH', false],
    ['9876', 'user', undefined, '5555', 'INVALID_OTP', false],
    ['9876', 'user', 1, '5555', 'INVALID_OTP', false],
    ['9876', 'user', 2, '5555', 'MAX_ATTEMPTS_EXCEEDED', false],
    ['9876', 'user', 2, '9876', undefined, true],
  ])(
    'verifies stored code=%s user=%s attempts=%s otp=%s',
    async (code, userId, attempts, otp, errorCode, isValid) => {
      values.set(`whatsapp_otp:${phone}`, code);
      values.set(`whatsapp_otp_user:${phone}`, userId);
      values.set(`whatsapp_otp_attempts:${phone}`, attempts);
      const response = await service.verifyWhatsAppOtp({
        phoneNumber: phone,
        userId: 'user',
        otp,
      });
      expect(response).toEqual({
        isValid,
        message:
          errorCode === 'OTP_EXPIRED'
            ? 'OTP not found or expired. Please request a new OTP.'
            : errorCode === 'USER_MISMATCH'
              ? 'Invalid verification request.'
              : errorCode === 'INVALID_OTP'
                ? 'Invalid OTP. Please check and try again.'
                : errorCode === 'MAX_ATTEMPTS_EXCEEDED'
                  ? 'Too many incorrect attempts. Please request a new OTP.'
                  : 'WhatsApp OTP verified successfully',
        ...(errorCode ? { errorCode } : {}),
      });
      if (isValid || errorCode === 'MAX_ATTEMPTS_EXCEEDED') {
        for (const prefix of [
          'whatsapp_otp',
          'whatsapp_otp_user',
          'whatsapp_otp_attempts',
        ])
          expect(redis.delete).toHaveBeenCalledWith(`${prefix}:${phone}`);
      } else if (errorCode === 'INVALID_OTP') {
        expect(redis.set).toHaveBeenCalledWith(
          `whatsapp_otp_attempts:${phone}`,
          Number(attempts || 0) + 1,
          600000,
        );
      } else expect(redis.delete).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['1111', { isValid: true, message: 'WhatsApp OTP verified successfully' }],
    [
      '2222',
      {
        isValid: false,
        message: 'Invalid OTP. Please check and try again.',
        errorCode: 'INVALID_OTP',
      },
    ],
    [
      '3333',
      {
        isValid: false,
        message: 'OTP not found or expired. Please request a new OTP.',
        errorCode: 'OTP_EXPIRED',
      },
    ],
    [
      '4444',
      {
        isValid: false,
        message: 'This number has already been verified.',
        errorCode: 'ALREADY_VERIFIED',
      },
    ],
  ] as const)(
    'returns configured test result for %s without reading OTP state',
    async (otp, expected) => {
      expect(
        await service.verifyWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          otp,
        }),
      ).toEqual(expected);
      expect(redis.get).toHaveBeenCalledTimes(1);
      expect(redis.get).toHaveBeenCalledWith(
        `whatsapp_otp_rate:verify:${phone}`,
      );
    },
  );
  it('current behaviour: concurrent wrong attempts use a non-atomic read and write', async () => {
    values.set(`whatsapp_otp:${phone}`, '9876');
    values.set(`whatsapp_otp_user:${phone}`, 'user');
    const request = { phoneNumber: phone, userId: 'user', otp: '5555' };
    const responses = await Promise.all([
      service.verifyWhatsAppOtp(request),
      service.verifyWhatsAppOtp(request),
    ]);
    expect(responses).toEqual(
      Array.from({ length: 2 }, () => ({
        isValid: false,
        message: 'Invalid OTP. Please check and try again.',
        errorCode: 'INVALID_OTP',
      })),
    );
    expect(values.get(`whatsapp_otp_attempts:${phone}`)).toBe(1);
  });
  it.each(['send', 'verify'] as const)(
    'wraps unexpected %s cache failures and preserves typed failures',
    async (operation) => {
      const run = () =>
        operation === 'send'
          ? service.sendWhatsAppOtp({
              phoneNumber: phone,
              userId: 'user',
              language: 'en',
            })
          : service.verifyWhatsAppOtp({
              phoneNumber: phone,
              userId: 'user',
              otp: '9876',
            });
      redis.get.mockRejectedValueOnce(new Error('cache unavailable'));
      await expect(run()).rejects.toBeInstanceOf(
        operation === 'send'
          ? Exceptions.WhatsAppOtpSendFailedException
          : Exceptions.WhatsAppOtpVerificationFailedException,
      );
      const typed = new Exceptions.OtpRateLimitExceededException();
      redis.get.mockRejectedValueOnce(typed);
      await expect(run()).rejects.toBe(typed);
    },
  );
  it.each(['set', 'delete', 'provider'] as const)(
    'wraps send failures at %s',
    async (step) => {
      const error = new Error('unavailable');
      if (step === 'provider') client.send.mockRejectedValueOnce(error);
      else redis[step].mockRejectedValueOnce(error);
      await expect(
        service.sendWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          language: 'en',
        }),
      ).rejects.toBeInstanceOf(Exceptions.WhatsAppOtpSendFailedException);
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'WhatsApp OTP send failed',
        error,
        { phone: '********7890' },
      );
    },
  );
  it('preserves a typed provider error', async () => {
    const error = new Exceptions.WhatsAppAuthenticationFailedException();
    client.send.mockRejectedValueOnce(error);
    await expect(
      service.sendWhatsAppOtp({
        phoneNumber: phone,
        userId: 'user',
        language: 'en',
      }),
    ).rejects.toBe(error);
    expect(Logger.prototype.error).not.toHaveBeenCalled();
  });
  it.each(['set', 'delete'] as const)(
    'wraps verification state mutation failures at %s',
    async (step) => {
      values.set(`whatsapp_otp:${phone}`, '9876');
      values.set(`whatsapp_otp_user:${phone}`, 'user');
      const error = new Error('unavailable');
      if (step === 'delete') redis.delete.mockRejectedValueOnce(error);
      else
        redis.set.mockImplementation(async (key: string, value: unknown) => {
          if (key.startsWith('whatsapp_otp_attempts:')) throw error;
          values.set(key, value);
        });
      await expect(
        service.verifyWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          otp: step === 'delete' ? '9876' : '5555',
        }),
      ).rejects.toBeInstanceOf(
        Exceptions.WhatsAppOtpVerificationFailedException,
      );
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'WhatsApp OTP verification failed',
        error,
        { phone: '********7890' },
      );
    },
  );
  it('consumes a successful code so it cannot be replayed', async () => {
    values.set(`whatsapp_otp:${phone}`, '9876');
    values.set(`whatsapp_otp_user:${phone}`, 'user');
    const input = { phoneNumber: phone, userId: 'user', otp: '9876' };
    expect(await service.verifyWhatsAppOtp(input)).toEqual({
      isValid: true,
      message: 'WhatsApp OTP verified successfully',
    });
    expect(await service.verifyWhatsAppOtp(input)).toEqual({
      isValid: false,
      message: 'OTP not found or expired. Please request a new OTP.',
      errorCode: 'OTP_EXPIRED',
    });
  });

  it.each([1, 2, 3])(
    'wraps a failed send cache write at step %s',
    async (step) => {
      const error = new Error('cache unavailable');
      let calls = 0;
      redis.set.mockImplementation(async (key: string, value: unknown) => {
        if (++calls === step) throw error;
        values.set(key, value);
      });
      await expect(
        service.sendWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          language: 'en',
        }),
      ).rejects.toBeInstanceOf(Exceptions.WhatsAppOtpSendFailedException);
      expect(client.send).not.toHaveBeenCalled();
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'WhatsApp OTP send failed',
        error,
        { phone: '********7890' },
      );
    },
  );
  it.each([2, 3, 4])(
    'wraps failed verification cache read at step %s',
    async (step) => {
      values.set(`whatsapp_otp:${phone}`, '9876');
      values.set(`whatsapp_otp_user:${phone}`, 'user');
      const error = new Error('cache unavailable');
      let calls = 0;
      redis.get.mockImplementation((async (key: string) => {
        if (++calls === step) throw error;
        return values.get(key);
      }) as typeof redis.get);
      await expect(
        service.verifyWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          otp: '5555',
        }),
      ).rejects.toBeInstanceOf(
        Exceptions.WhatsAppOtpVerificationFailedException,
      );
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'WhatsApp OTP verification failed',
        error,
        { phone: '********7890' },
      );
    },
  );
  it.each([1, 2, 3])(
    'wraps failed successful-code deletion at step %s',
    async (step) => {
      values.set(`whatsapp_otp:${phone}`, '9876');
      values.set(`whatsapp_otp_user:${phone}`, 'user');
      const error = new Error('cache unavailable');
      let calls = 0;
      redis.delete.mockImplementation(async () => {
        if (++calls === step) throw error;
      });
      await expect(
        service.verifyWhatsAppOtp({
          phoneNumber: phone,
          userId: 'user',
          otp: '9876',
        }),
      ).rejects.toBeInstanceOf(
        Exceptions.WhatsAppOtpVerificationFailedException,
      );
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'WhatsApp OTP verification failed',
        error,
        { phone: '********7890' },
      );
    },
  );
});
