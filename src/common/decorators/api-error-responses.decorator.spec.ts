jest.mock('@sentry/nestjs', () => ({
  SentryExceptionCaptured:
    () =>
    (_target: unknown, _property: string, descriptor: PropertyDescriptor) =>
      descriptor,
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
import { ApiErrorResponses } from './api-error-responses.decorator';
describe('ApiErrorResponses', () => {
  it.each([undefined, { takesInput: false }, { takesInput: true }])(
    'documents expected errors for %j',
    (options) => {
      @ApiErrorResponses(options)
      class Documented {}
      const responses = Reflect.getMetadata(
        'swagger/apiResponse',
        Documented,
      ) as Record<string, { description: string }>;
      expect(Object.keys(responses).sort()).toEqual(
        options?.takesInput === false
          ? ['401', '403', '500']
          : ['400', '401', '403', '500'],
      );
      expect(responses['401'].description).toBe(
        'No token, or the token is invalid or expired',
      );
    },
  );
});
