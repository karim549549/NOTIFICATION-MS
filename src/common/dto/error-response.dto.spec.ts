import { ErrorResponseSchema } from './error-response.dto';
describe('ErrorResponseSchema', () => {
  const error = {
    statusCode: 400,
    message: 'Invalid input',
    errorCode: 'ValidationFailed',
  };
  it.each([undefined, [], [{ field: 'phoneNumber', message: 'required' }]])(
    'accepts optional fields %j',
    (fields) => {
      expect(
        ErrorResponseSchema.parse({ ...error, ...(fields ? { fields } : {}) }),
      ).toEqual({ ...error, ...(fields ? { fields } : {}) });
    },
  );
  it.each([
    { statusCode: 400.5 },
    { statusCode: '400' },
    { message: [] },
    { errorCode: null },
    { fields: 'invalid' },
    { fields: [{ field: 1, message: 'required' }] },
    { fields: [{ field: 'phone', message: 1 }] },
  ])('rejects malformed error %j', (change) => {
    expect(ErrorResponseSchema.safeParse({ ...error, ...change }).success).toBe(
      false,
    );
  });
});
