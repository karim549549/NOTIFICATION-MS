import { Injectable } from '@nestjs/common';
import { BaseValidationHandler } from '../../common/handlers/base-validation.handler';
import { WhatsAppInvalidPhoneNumberException } from '../exceptions/verification-exceptions';

const E164_DIGITS = /^[1-9]\d{7,14}$/;

@Injectable()
export class VerificationValidationHandler extends BaseValidationHandler {
  protected override createException(message: string): Error {
    return new WhatsAppInvalidPhoneNumberException(message);
  }

  validateOtpSend(phone: string): void {
    this.ensurePhoneNumber(phone);
  }

  validateOtpVerification(phone: string): void {
    this.ensurePhoneNumber(phone);
  }

  private ensurePhoneNumber(phone: string): void {
    if (!E164_DIGITS.test(phone)) {
      this.fail(
        'Phone number must be in international format, like +9665XXXXXXXX',
      );
    }
  }
}
