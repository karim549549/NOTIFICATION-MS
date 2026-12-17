import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import { CustomHttpException } from '../common/exceptions/custom-http.exception';
import { AppConfig } from '../config/configuration';
import { RedisService } from '../redis/redis.service';
import { SendWhatsAppOtpDto, VerifyWhatsAppOtpDto } from './dto/otp.dto';
import {
  OtpRateLimitExceededException,
  WhatsAppOtpSendFailedException,
  WhatsAppOtpVerificationFailedException,
} from './exceptions/verification-exceptions';
import { VerificationValidationHandler } from './handlers/verification-validation.handler';
import { UnifonicWhatsappClient } from './integrations/unifonic-whatsapp.client';
import { OtpRateCounter } from './interfaces/otp-rate-counter.interface';
import { OtpState } from './interfaces/otp-state.interface';
import { WhatsAppOtpResponse } from './interfaces/whatsapp-otp-response.interface';
import { WhatsAppVerificationResponse } from './interfaces/whatsapp-verification-response.interface';
import { OtpRateLimitPolicy } from './policies/otp-rate-limit.policy';
import { OtpTestCodePolicy } from './policies/otp-test-code.policy';
import { OtpVerificationPolicy } from './policies/otp-verification.policy';

const OTP_TTL_MS = 600_000;

@Injectable()
export class VerificationService {
  private readonly logger = new Logger(VerificationService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly validationHandler: VerificationValidationHandler,
    private readonly redis: RedisService,
    private readonly client: UnifonicWhatsappClient,
    private readonly verificationPolicy: OtpVerificationPolicy,
    private readonly testCodePolicy: OtpTestCodePolicy,
    private readonly rateLimitPolicy: OtpRateLimitPolicy,
  ) {}

  async sendWhatsAppOtp(
    request: SendWhatsAppOtpDto,
  ): Promise<WhatsAppOtpResponse> {
    const phone = this.normalisePhoneNumber(request.phoneNumber);
    const masked = phone.replace(/\d(?=(?:\D*\d){4})/g, '*');
    this.validationHandler.validateOtpSend(phone);
    try {
      await this.enforceRateLimit(phone, 'send', 3);
      const code = randomInt(1000, 10000).toString();
      await this.storeCode(phone, code, request.userId);

      const settings =
        this.config.getOrThrow<AppConfig['unifonic']>('unifonic');
      if (!settings.whatsappEnabled) {
        this.logger.log(
          `WhatsApp sending is disabled. Would have sent OTP to +${masked}`,
        );
        const messageId = `mock_${randomInt(1_000_000_000)}`;
        return {
          success: true,
          message: 'WhatsApp sending is disabled in this environment',
          messageId,
          data: {
            messageId,
            status: 'Simulated',
            recipient: `+${phone}`,
            timeCreated: new Date().toISOString(),
          },
        };
      }

      const result = await this.client.send(
        phone,
        code,
        request.language ?? 'en',
      );
      return {
        success: true,
        message: 'WhatsApp OTP sent successfully',
        messageId: result.messageId,
        data: {
          messageId: result.messageId,
          status: result.message || 'Message queued',
          recipient: `+${phone}`,
          timeCreated: new Date().toISOString(),
        },
      };
    } catch (error) {
      if (error instanceof CustomHttpException) throw error;
      this.logger.error('WhatsApp OTP send failed', error, { phone: masked });
      throw new WhatsAppOtpSendFailedException();
    }
  }

  async verifyWhatsAppOtp(
    request: VerifyWhatsAppOtpDto,
  ): Promise<WhatsAppVerificationResponse> {
    const phone = this.normalisePhoneNumber(request.phoneNumber);
    const masked = phone.replace(/\d(?=(?:\D*\d){4})/g, '*');
    this.validationHandler.validateOtpVerification(phone);
    try {
      await this.enforceRateLimit(phone, 'verify', 5);
      const settings =
        this.config.getOrThrow<AppConfig['unifonic']>('unifonic');
      const testResult = this.testCodePolicy.decide({
        environment: this.config.getOrThrow<AppConfig['nodeEnv']>('nodeEnv'),
        allowUatTesting: this.config.getOrThrow<boolean>('allowUatTesting'),
        code: request.otp,
        correctCode: settings.correctCode,
        incorrectCode: settings.incorrectCode,
        expiredCode: settings.expiredCode,
        alreadyVerifiedCode: settings.alreadyVerifiedCode,
      });
      if (testResult.outcome === 'matched') {
        this.logger.log(
          `WhatsApp OTP test verification for ${masked}: ${testResult.response.errorCode ?? 'valid'}`,
        );
        return testResult.response;
      }

      const stored: OtpState = {
        code: await this.getCode(phone),
        userId: undefined,
        attempts: undefined,
      };
      if (stored.code) {
        stored.userId = await this.getUserId(phone);
        if (stored.userId === request.userId && stored.code !== request.otp) {
          stored.attempts = await this.getAttempts(phone);
        }
      }
      const decision = this.verificationPolicy.decide(request, stored);
      if (decision.outcome === 'valid' || decision.outcome === 'exhausted') {
        await this.deleteCode(phone);
      } else if (decision.outcome === 'invalid') {
        await this.storeAttempts(phone, decision.attempts);
      }

      this.logger.log(
        `WhatsApp OTP verification for ${masked}: ${decision.outcome}`,
      );
      return decision.response;
    } catch (error) {
      if (error instanceof CustomHttpException) throw error;
      this.logger.error('WhatsApp OTP verification failed', error, {
        phone: masked,
      });
      throw new WhatsAppOtpVerificationFailedException();
    }
  }

  private async enforceRateLimit(
    phone: string,
    operation: 'send' | 'verify',
    limit: number,
  ): Promise<void> {
    const stored = await this.getRateCounter(phone, operation);
    const now = Date.now();
    const counter =
      stored && stored.expiresAt > now
        ? stored
        : { count: 0, expiresAt: now + 60_000 };
    if (this.rateLimitPolicy.decide(counter.count, limit).outcome === 'block') {
      throw new OtpRateLimitExceededException();
    }
    await this.storeRateCounter(
      phone,
      operation,
      { ...counter, count: counter.count + 1 },
      counter.expiresAt - now,
    );
  }

  private getCode(phone: string): Promise<string | undefined> {
    return this.redis.get<string>(`whatsapp_otp:${phone}`);
  }

  private getUserId(phone: string): Promise<string | undefined> {
    return this.redis.get<string>(`whatsapp_otp_user:${phone}`);
  }

  private getAttempts(phone: string): Promise<number | undefined> {
    return this.redis.get<number>(`whatsapp_otp_attempts:${phone}`);
  }

  private async storeCode(
    phone: string,
    code: string,
    userId: string,
  ): Promise<void> {
    await this.redis.set(`whatsapp_otp:${phone}`, code, OTP_TTL_MS);
    await this.redis.set(`whatsapp_otp_user:${phone}`, userId, OTP_TTL_MS);
    await this.redis.delete(`whatsapp_otp_attempts:${phone}`);
  }

  private storeAttempts(phone: string, attempts: number): Promise<void> {
    return this.redis.set(
      `whatsapp_otp_attempts:${phone}`,
      attempts,
      OTP_TTL_MS,
    );
  }

  private async deleteCode(phone: string): Promise<void> {
    await this.redis.delete(`whatsapp_otp:${phone}`);
    await this.redis.delete(`whatsapp_otp_user:${phone}`);
    await this.redis.delete(`whatsapp_otp_attempts:${phone}`);
  }

  private getRateCounter(
    phone: string,
    operation: 'send' | 'verify',
  ): Promise<OtpRateCounter | undefined> {
    return this.redis.get<OtpRateCounter>(
      `whatsapp_otp_rate:${operation}:${phone}`,
    );
  }

  private storeRateCounter(
    phone: string,
    operation: 'send' | 'verify',
    counter: OtpRateCounter,
    ttlMs: number,
  ): Promise<void> {
    return this.redis.set(
      `whatsapp_otp_rate:${operation}:${phone}`,
      counter,
      ttlMs,
    );
  }

  private normalisePhoneNumber(phoneNumber: string): string {
    if (!phoneNumber || typeof phoneNumber !== 'string') return '';
    return phoneNumber.replace(/[\s().-]/g, '').replace(/^(\+|00)/, '');
  }
}
