jest.mock('@sentry/nestjs', () => ({
  SentryExceptionCaptured:
    () =>
    (_target: unknown, _property: string, descriptor: PropertyDescriptor) =>
      descriptor,
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
import {
  ArgumentsHost,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { WhatsAppSendFailedException } from '../../verification/exceptions/verification-exceptions';
describe('AllExceptionsFilter', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  function run(error: unknown, url = '/route') {
    const json = jest.fn();
    const status = jest.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({
          method: 'GET',
          url,
          body: 'private body',
          headers: { authorization: 'private token' },
        }),
      }),
    } as unknown as ArgumentsHost;
    new AllExceptionsFilter().catch(error, host);
    return { json, status };
  }
  it.each([
    [new NotFoundException('Missing'), 404, 'Missing', 'NotFound', undefined],
    [
      new WhatsAppSendFailedException(),
      500,
      'Failed to send WhatsApp message',
      'WhatsAppSendFailedException',
      undefined,
    ],
    [
      new HttpException(
        {
          message: ['a', 'b'],
          errorCode: 'Explicit',
          fields: [{ field: 'x', message: 'bad' }],
        },
        422,
      ),
      422,
      ['a', 'b'],
      'Explicit',
      [{ field: 'x', message: 'bad' }],
    ],
    [
      new HttpException({ message: 12, errorCode: 3, fields: 'invalid' }, 409),
      409,
      'Http Exception',
      'Http',
      undefined,
    ],
  ])('formats HTTP error %s', (error, code, message, errorCode, fields) => {
    const result = run(error);
    expect(result.status).toHaveBeenCalledWith(code);
    expect(result.json).toHaveBeenCalledWith({
      statusCode: code,
      message,
      errorCode,
      ...(fields ? { fields } : {}),
    });
    expect(Logger.prototype.error).not.toHaveBeenCalled();
  });
  it.each([new Error('internal'), 'string failure', null])(
    'hides unexpected error %s',
    (error) => {
      const result = run(error);
      expect(result.json).toHaveBeenCalledWith({
        statusCode: 500,
        message: 'Internal server error',
        errorCode: 'InternalServerError',
      });
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'Unhandled exception on GET /route',
        error instanceof Error ? error.stack : String(error),
      );
    },
  );
  it('does not put query values in the route log', () => {
    run(new Error('internal'), '/route?token=private-query-token');
    expect(
      JSON.stringify((Logger.prototype.error as jest.Mock).mock.calls),
    ).not.toContain('private-query-token');
  });
});
