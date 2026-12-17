import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ErrorResponseDto } from '../dto/error-response.dto';

export const ApiErrorResponses = (
  options: { takesInput: boolean } = { takesInput: true },
): MethodDecorator & ClassDecorator =>
  applyDecorators(
    ...(options.takesInput
      ? [
          ApiBadRequestResponse({
            description:
              'The request failed validation (errorCode ValidationFailed)',
            type: ErrorResponseDto,
          }),
        ]
      : []),
    ApiUnauthorizedResponse({
      description: 'No token, or the token is invalid or expired',
      type: ErrorResponseDto,
    }),
    ApiForbiddenResponse({
      description: 'The caller is not allowed to do this',
      type: ErrorResponseDto,
    }),
    ApiInternalServerErrorResponse({
      description: 'Unexpected failure (errorCode InternalServerError)',
      type: ErrorResponseDto,
    }),
  );
