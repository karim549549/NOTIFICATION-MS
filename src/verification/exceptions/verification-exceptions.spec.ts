import * as Exceptions from './verification-exceptions';
describe('Verification exceptions', () => {
  it('keeps the provider rejection message when present', () => {
    const error = new Exceptions.WhatsAppRequestRejectedException({
      status: 422,
      message: 'Rejected',
    });
    expect(error.message).toBe('Rejected');
    expect(error.getStatus()).toBe(400);
  });

  it.each(Object.values(Exceptions))(
    'exceptions expose their fixed class code: %s',
    (Exception) => {
      const error =
        Exception === Exceptions.WhatsAppConfigurationMissingException
          ? new Exceptions.WhatsAppConfigurationMissingException([
              'unifonic.publicKey',
            ])
          : Exception === Exceptions.WhatsAppRequestRejectedException
            ? new Exceptions.WhatsAppRequestRejectedException({ status: 422 })
            : Exception === Exceptions.WhatsAppInvalidPhoneNumberException
              ? new Exceptions.WhatsAppInvalidPhoneNumberException(
                  'Invalid phone',
                )
              : new (
                  Exception as new () => Exceptions.WhatsAppSendFailedException
                )();
      expect(error.getErrorCode()).toBe(Exception.name);
      const statuses: Record<string, number> = {
        WhatsAppConfigurationMissingException: 500,
        WhatsAppAuthenticationFailedException: 401,
        WhatsAppPermissionDeniedException: 403,
        WhatsAppTemplateNotFoundException: 404,
        WhatsAppRequestRejectedException: 400,
        WhatsAppSendFailedException: 500,
        WhatsAppOtpSendFailedException: 500,
        WhatsAppOtpVerificationFailedException: 500,
        WhatsAppInvalidPhoneNumberException: 400,
        OtpRateLimitExceededException: 429,
      };
      expect(error.getStatus()).toBe(statuses[Exception.name]);
      const messages: Record<string, string> = {
        WhatsAppConfigurationMissingException:
          'Unifonic WhatsApp configuration is missing: unifonic.publicKey',
        WhatsAppAuthenticationFailedException: 'WhatsApp authentication failed',
        WhatsAppPermissionDeniedException: 'WhatsApp permission denied',
        WhatsAppTemplateNotFoundException: 'WhatsApp template not found',
        WhatsAppRequestRejectedException: 'Request failed with status code 422',
        WhatsAppSendFailedException: 'Failed to send WhatsApp message',
        WhatsAppOtpSendFailedException:
          'Failed to send WhatsApp OTP. Please try again later.',
        WhatsAppOtpVerificationFailedException:
          'Failed to verify WhatsApp OTP. Please try again later.',
        WhatsAppInvalidPhoneNumberException: 'Invalid phone',
        OtpRateLimitExceededException: 'ThrottlerException: Too Many Requests',
      };
      expect(error.message).toBe(messages[Exception.name]);
      expect(error.getResponse()).toBe(messages[Exception.name]);
    },
  );
});
