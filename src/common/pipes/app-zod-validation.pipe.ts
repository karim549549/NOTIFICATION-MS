import { PipeTransform } from '@nestjs/common';
import { createZodValidationPipe } from 'nestjs-zod';
import { ZodError } from 'zod';
import { ValidationException } from '../exceptions/validation.exception';

export const AppZodValidationPipe: new () => PipeTransform =
  createZodValidationPipe({
    createValidationException: (error) =>
      new ValidationException({
        message: 'Validation failed',
        errorCode: 'ValidationFailed',
        fields:
          error instanceof ZodError
            ? error.issues.map((issue) => ({
                field: issue.path.map(String).join('.'),
                message: issue.message,
              }))
            : [],
      }),
  });
