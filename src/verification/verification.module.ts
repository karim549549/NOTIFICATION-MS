import { Module } from '@nestjs/common';
import { VerificationService } from './verification.service';
import { VerificationController } from './verification.controller';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { UnifonicWhatsappClient } from './integrations/unifonic-whatsapp.client';
import { VerificationValidationHandler } from './handlers/verification-validation.handler';
import { OtpRateLimitPolicy } from './policies/otp-rate-limit.policy';
import { OtpTestCodePolicy } from './policies/otp-test-code.policy';
import { OtpVerificationPolicy } from './policies/otp-verification.policy';

@Module({
  providers: [
    VerificationService,
    VerificationValidationHandler,
    ApiKeyGuard,
    UnifonicWhatsappClient,
    OtpRateLimitPolicy,
    OtpTestCodePolicy,
    OtpVerificationPolicy,
  ],
  controllers: [VerificationController],
  exports: [VerificationService],
})
export class VerificationModule {}
