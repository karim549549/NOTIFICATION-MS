import { Injectable } from '@nestjs/common';
import { VerifyWhatsAppOtpDto } from '../dto/otp.dto';
import { OtpErrorCode } from '../enums/otp-error-code.enum';
import { OtpState } from '../interfaces/otp-state.interface';
import { OtpVerificationDecision } from '../interfaces/otp-verification-decision.interface';

@Injectable()
export class OtpVerificationPolicy {
  decide(
    request: VerifyWhatsAppOtpDto,
    stored: OtpState,
  ): OtpVerificationDecision {
    if (!stored.code) {
      return {
        outcome: 'expired',
        response: {
          isValid: false,
          message: 'OTP not found or expired. Please request a new OTP.',
          errorCode: OtpErrorCode.OTP_EXPIRED,
        },
      };
    }
    if (stored.userId !== request.userId) {
      return {
        outcome: 'user_mismatch',
        response: {
          isValid: false,
          message: 'Invalid verification request.',
          errorCode: OtpErrorCode.USER_MISMATCH,
        },
      };
    }
    if (stored.code !== request.otp) {
      const attempts = (Number(stored.attempts) || 0) + 1;
      if (attempts >= 3) {
        return {
          outcome: 'exhausted',
          response: {
            isValid: false,
            message: 'Too many incorrect attempts. Please request a new OTP.',
            errorCode: OtpErrorCode.MAX_ATTEMPTS_EXCEEDED,
          },
        };
      }
      return {
        outcome: 'invalid',
        attempts,
        response: {
          isValid: false,
          message: 'Invalid OTP. Please check and try again.',
          errorCode: OtpErrorCode.INVALID_OTP,
        },
      };
    }
    return {
      outcome: 'valid',
      response: {
        isValid: true,
        message: 'WhatsApp OTP verified successfully',
      },
    };
  }
}
