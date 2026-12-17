import { HttpStatus } from '@nestjs/common';
import { CustomHttpException } from '../../common/exceptions/custom-http.exception';
import { UnifonicErrorResponse } from '../interfaces/unifonic-error-response.interface';

export class WhatsAppConfigurationMissingException extends CustomHttpException {
  constructor(missingKeys: ('unifonic.publicKey' | 'unifonic.secretKey')[]) {
    super(
      `Unifonic WhatsApp configuration is missing: ${missingKeys.join(', ')}`,
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  getErrorCode(): string {
    return WhatsAppConfigurationMissingException.name;
  }
}

export class WhatsAppAuthenticationFailedException extends CustomHttpException {
  constructor() {
    super('WhatsApp authentication failed', HttpStatus.UNAUTHORIZED);
  }

  getErrorCode(): string {
    return WhatsAppAuthenticationFailedException.name;
  }
}

export class WhatsAppPermissionDeniedException extends CustomHttpException {
  constructor() {
    super('WhatsApp permission denied', HttpStatus.FORBIDDEN);
  }

  getErrorCode(): string {
    return WhatsAppPermissionDeniedException.name;
  }
}

export class WhatsAppTemplateNotFoundException extends CustomHttpException {
  constructor() {
    super('WhatsApp template not found', HttpStatus.NOT_FOUND);
  }

  getErrorCode(): string {
    return WhatsAppTemplateNotFoundException.name;
  }
}

export class WhatsAppRequestRejectedException extends CustomHttpException {
  constructor(response: UnifonicErrorResponse) {
    super(
      response.message || `Request failed with status code ${response.status}`,
      HttpStatus.BAD_REQUEST,
    );
  }

  getErrorCode(): string {
    return WhatsAppRequestRejectedException.name;
  }
}

export class WhatsAppSendFailedException extends CustomHttpException {
  constructor() {
    super('Failed to send WhatsApp message', HttpStatus.INTERNAL_SERVER_ERROR);
  }

  getErrorCode(): string {
    return WhatsAppSendFailedException.name;
  }
}

export class WhatsAppOtpSendFailedException extends CustomHttpException {
  constructor() {
    super(
      'Failed to send WhatsApp OTP. Please try again later.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  getErrorCode(): string {
    return WhatsAppOtpSendFailedException.name;
  }
}

export class WhatsAppOtpVerificationFailedException extends CustomHttpException {
  constructor() {
    super(
      'Failed to verify WhatsApp OTP. Please try again later.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }

  getErrorCode(): string {
    return WhatsAppOtpVerificationFailedException.name;
  }
}

export class WhatsAppInvalidPhoneNumberException extends CustomHttpException {
  constructor(message: string) {
    super(message, HttpStatus.BAD_REQUEST);
  }

  getErrorCode(): string {
    return WhatsAppInvalidPhoneNumberException.name;
  }
}

export class OtpRateLimitExceededException extends CustomHttpException {
  constructor() {
    super(
      'ThrottlerException: Too Many Requests',
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  getErrorCode(): string {
    return OtpRateLimitExceededException.name;
  }
}
