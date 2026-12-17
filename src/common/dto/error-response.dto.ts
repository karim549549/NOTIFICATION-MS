import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const ErrorResponseSchema = z
  .object({
    statusCode: z.number().int().describe('The HTTP status code'),
    message: z.string().describe('What went wrong, in words'),
    errorCode: z
      .string()
      .describe('Stable code to branch on, such as ValidationFailed'),
    fields: z
      .array(z.object({ field: z.string(), message: z.string() }))
      .optional()
      .describe('One entry per invalid input; only on validation errors'),
  })
  .meta({ id: 'ErrorResponse' });

export class ErrorResponseDto extends createZodDto(ErrorResponseSchema) {}
