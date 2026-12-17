jest.mock('@sentry/nestjs', () => ({
  SentryExceptionCaptured:
    () =>
    (_target: unknown, _property: string, descriptor: PropertyDescriptor) =>
      descriptor,
  captureException: jest.fn(),
  captureMessage: jest.fn(),
}));
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { AppZodValidationPipe } from './app-zod-validation.pipe';
import { ValidationException } from '../exceptions/validation.exception';
describe('AppZodValidationPipe', () => {
  it('validates nested field paths and passes non DTO parameters through', () => {
    class Input extends createZodDto(
      z.object({ items: z.array(z.object({ id: z.string() })) }),
    ) {}
    const pipe = new AppZodValidationPipe();
    expect(
      pipe.transform(
        { items: [{ id: 'ok' }] },
        { type: 'body', metatype: Input },
      ),
    ).toEqual({ items: [{ id: 'ok' }] });
    expect(pipe.transform('raw', { type: 'param', metatype: String })).toBe(
      'raw',
    );
    try {
      pipe.transform({ items: [{ id: 1 }] }, { type: 'body', metatype: Input });
      throw new Error('expected validation failure');
    } catch (error) {
      expect(error).toBeInstanceOf(ValidationException);
      expect((error as ValidationException).getResponse()).toEqual({
        message: 'Validation failed',
        errorCode: 'ValidationFailed',
        fields: [
          { field: 'items.0.id', message: expect.stringContaining('string') },
        ],
      });
    }
  });
  it('returns empty field details for a non-Zod error from the validation adapter', () => {
    jest.isolateModules(() => {
      let createException: ((error: unknown) => Error) | undefined;
      jest.doMock('nestjs-zod', () => ({
        createZodValidationPipe: (options: {
          createValidationException: (error: unknown) => Error;
        }) => {
          createException = options.createValidationException;
          return class {};
        },
      }));
      try {
        jest.requireActual('../pipes/app-zod-validation.pipe');
        const error = createException!(
          new Error('adapter failure'),
        ) as ValidationException;
        expect(error.getStatus()).toBe(400);
        expect(error.getResponse()).toEqual({
          message: 'Validation failed',
          errorCode: 'ValidationFailed',
          fields: [],
        });
      } finally {
        jest.dontMock('nestjs-zod');
      }
    });
  });
});
