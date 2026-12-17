import { Injectable } from '@nestjs/common';
import { OtpErrorCode } from '../enums/otp-error-code.enum';
import { OtpTestCodeDecision } from '../interfaces/otp-test-code-decision.interface';
import { OtpTestCodeRequest } from '../interfaces/otp-test-code-request.interface';

@Injectable()
export class OtpTestCodePolicy {
  decide(request: OtpTestCodeRequest): OtpTestCodeDecision {
    if (
      request.environment === 'PROD' ||
      request.environment === 'production' ||
      (request.environment === 'UAT' && !request.allowUatTesting)
    ) {
      return { outcome: 'none' };
    }
    if (request.code === request.correctCode) {
      return {
        outcome: 'matched',
        response: {
          isValid: true,
          message: 'WhatsApp OTP verified successfully',
        },
      };
    }
    if (request.code === request.incorrectCode) {
      return {
        outcome: 'matched',
        response: {
          isValid: false,
          message: 'Invalid OTP. Please check and try again.',
          errorCode: OtpErrorCode.INVALID_OTP,
        },
      };
    }
    if (request.code === request.expiredCode) {
      return {
        outcome: 'matched',
        response: {
          isValid: false,
          message: 'OTP not found or expired. Please request a new OTP.',
          errorCode: OtpErrorCode.OTP_EXPIRED,
        },
      };
    }
    if (request.code === request.alreadyVerifiedCode) {
      return {
        outcome: 'matched',
        response: {
          isValid: false,
          message: 'This number has already been verified.',
          errorCode: OtpErrorCode.ALREADY_VERIFIED,
        },
      };
    }
    return { outcome: 'none' };
  }
}
