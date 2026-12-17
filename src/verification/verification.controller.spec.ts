import { INestApplication, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { VerificationController } from './verification.controller';
import { VerificationService } from './verification.service';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { AppZodValidationPipe } from '../common/pipes/app-zod-validation.pipe';
import { AllExceptionsFilter } from '../common/filters/all-exceptions.filter';
import { WhatsAppInvalidPhoneNumberException } from './exceptions/verification-exceptions';
describe('VerificationController', () => {
  let app: INestApplication;
  const verification: jest.Mocked<
    Pick<VerificationService, 'sendWhatsAppOtp' | 'verifyWhatsAppOtp'>
  > = { sendWhatsAppOtp: jest.fn(), verifyWhatsAppOtp: jest.fn() };
  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      controllers: [VerificationController],
      providers: [
        ApiKeyGuard,
        {
          provide: ConfigService,
          useValue: new ConfigService({ apiKey: 'dummy-http-key' }),
        },
        { provide: VerificationService, useValue: verification },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new AppZodValidationPipe());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
  });
  beforeEach(() => {
    jest.clearAllMocks();
  });
  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });
  it('declares public JWT bypass and the API key guard', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, VerificationController)).toBe(
      true,
    );
    expect(Reflect.getMetadata('__guards__', VerificationController)).toEqual([
      ApiKeyGuard,
    ]);
    expect(Reflect.getMetadata('path', VerificationController)).toBe(
      'whatsapp',
    );
  });
  it.each([undefined, 'wrong-key'])(
    'rejects OTP without the shared API key (%s)',
    async (key) => {
      const call = request(app.getHttpServer()).post('/whatsapp/send-otp');
      if (key) call.set('x-api-key', key);
      expect(
        (
          await call
            .send({ phoneNumber: '201234567890', userId: 'user' })
            .expect(401)
        ).body,
      ).toEqual({
        statusCode: 401,
        message: 'Unauthorized',
        errorCode: 'Unauthorized',
      });
      expect(verification.sendWhatsAppOtp).not.toHaveBeenCalled();
    },
  );
  it('validates input and returns field errors', async () => {
    const response = await request(app.getHttpServer())
      .post('/whatsapp/verify-otp')
      .set('x-api-key', 'dummy-http-key')
      .send({ phoneNumber: '201234567890', userId: 'user', otp: 'abc' })
      .expect(400);
    expect(response.body).toEqual({
      statusCode: 400,
      message: 'Validation failed',
      errorCode: 'ValidationFailed',
      fields: [{ field: 'otp', message: 'OTP must be exactly 4 digits' }],
    });
    expect(verification.verifyWhatsAppOtp).not.toHaveBeenCalled();
  });
  it('accepts API key without JWT and forwards parsed send input', async () => {
    const data = {
      success: true,
      message: 'Sent',
      messageId: 'id',
      data: {
        messageId: 'id',
        status: 'queued',
        recipient: '+201234567890',
        timeCreated: '2026-01-01T00:00:00.000Z',
      },
    };
    verification.sendWhatsAppOtp.mockResolvedValue(data);
    const response = await request(app.getHttpServer())
      .post('/whatsapp/send-otp')
      .set('x-api-key', 'dummy-http-key')
      .send({ phoneNumber: '201234567890', userId: 'user' })
      .expect(200);
    expect(response.body).toEqual({
      statusCode: 200,
      timestamp: expect.stringMatching(/^\d{4}-/),
      data,
    });
    expect(verification.sendWhatsAppOtp).toHaveBeenCalledWith({
      phoneNumber: '201234567890',
      userId: 'user',
      language: 'en',
    });
  });
  it('returns verification results inside the response envelope', async () => {
    const data = { isValid: true, message: 'Verified' };
    verification.verifyWhatsAppOtp.mockResolvedValue(data);
    const input = { phoneNumber: '201234567890', userId: 'user', otp: '1234' };
    const response = await request(app.getHttpServer())
      .post('/whatsapp/verify-otp')
      .set('x-api-key', 'dummy-http-key')
      .send(input)
      .expect(200);
    expect(response.body).toEqual({
      statusCode: 200,
      timestamp: expect.stringMatching(/^\d{4}-/),
      data,
    });
    expect(verification.verifyWhatsAppOtp).toHaveBeenCalledWith(input);
  });
  it.each([true, false])(
    'formats typed and unexpected service errors (typed=%s)',
    async (typed) => {
      verification.sendWhatsAppOtp.mockRejectedValue(
        typed
          ? new WhatsAppInvalidPhoneNumberException('Invalid phone')
          : new Error('private internal details'),
      );
      const response = await request(app.getHttpServer())
        .post('/whatsapp/send-otp')
        .set('x-api-key', 'dummy-http-key')
        .send({ phoneNumber: '201234567890', userId: 'user' })
        .expect(typed ? 400 : 500);
      expect(response.body).toEqual(
        typed
          ? {
              statusCode: 400,
              message: 'Invalid phone',
              errorCode: 'WhatsAppInvalidPhoneNumberException',
            }
          : {
              statusCode: 500,
              message: 'Internal server error',
              errorCode: 'InternalServerError',
            },
      );
    },
  );

  it.each([
    ['send-otp', {}, ['phoneNumber', 'userId']],
    [
      'send-otp',
      { phoneNumber: '201234567890', userId: 'user', language: 'fr' },
      ['language'],
    ],
    ['verify-otp', { phoneNumber: '201234567890', otp: '1234' }, ['userId']],
  ] as const)(
    'rejects invalid %s body %j before forwarding',
    async (route, body, fields) => {
      const response = await request(app.getHttpServer())
        .post(`/whatsapp/${route}`)
        .set('x-api-key', 'dummy-http-key')
        .send(body)
        .expect(400);
      const result = response.body as {
        errorCode: string;
        fields: { field: string; message: string }[];
      };
      expect(result.errorCode).toBe('ValidationFailed');
      expect(result.fields.map((field) => field.field)).toEqual(fields);
      expect(verification.sendWhatsAppOtp).not.toHaveBeenCalled();
      expect(verification.verifyWhatsAppOtp).not.toHaveBeenCalled();
    },
  );
  it('declares POST routes with status 200 and their expected error responses', () => {
    for (const [handler, path, statuses] of [
      [
        VerificationController.prototype.sendWhatsAppOtp,
        'send-otp',
        ['200', '400', '401', '403', '404', '429', '500'],
      ],
      [
        VerificationController.prototype.verifyWhatsAppOtp,
        'verify-otp',
        ['200', '400', '401', '403', '429', '500'],
      ],
    ] as const) {
      expect(Reflect.getMetadata('path', handler)).toBe(path);
      expect(Reflect.getMetadata('method', handler)).toBe(1);
      expect(Reflect.getMetadata('__httpCode__', handler)).toBe(200);
      expect(
        Object.keys(Reflect.getMetadata('swagger/apiResponse', handler)),
      ).toEqual(statuses);
    }
  });
  it('preserves verification service failures', async () => {
    const error = new WhatsAppInvalidPhoneNumberException('Invalid phone');
    verification.verifyWhatsAppOtp.mockRejectedValueOnce(error);
    const response = await request(app.getHttpServer())
      .post('/whatsapp/verify-otp')
      .set('x-api-key', 'dummy-http-key')
      .send({ phoneNumber: 'bad', userId: 'user', otp: '1234' })
      .expect(400);
    expect(response.body).toEqual({
      statusCode: 400,
      message: 'Invalid phone',
      errorCode: 'WhatsAppInvalidPhoneNumberException',
    });
    expect(verification.verifyWhatsAppOtp).toHaveBeenCalledWith({
      phoneNumber: 'bad',
      userId: 'user',
      otp: '1234',
    });
  });
});
