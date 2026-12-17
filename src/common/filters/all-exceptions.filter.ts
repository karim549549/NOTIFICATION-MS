import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { SentryExceptionCaptured } from '@sentry/nestjs';
import { Request, Response } from 'express';
import { CustomHttpException } from '../exceptions/custom-http.exception';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  @SentryExceptionCaptured()
  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const response = http.getResponse<Response>();
    const request = http.getRequest<Request>();

    if (!(exception instanceof HttpException)) {
      this.logUnhandled(exception, request);
      response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
        statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Internal server error',
        errorCode: 'InternalServerError',
      });
      return;
    }

    const statusCode = exception.getStatus();
    const body = exception.getResponse();
    const fields = typeof body === 'string' ? {} : this.readBody(body);

    response.status(statusCode).json({
      statusCode,
      message: fields.message ?? exception.message,
      errorCode: fields.errorCode ?? this.errorCodeOf(exception),
      ...(fields.fields ? { fields: fields.fields } : {}),
    });
  }

  private errorCodeOf(exception: HttpException): string {
    return exception instanceof CustomHttpException
      ? exception.getErrorCode()
      : exception.constructor.name.replace(/Exception$/, '');
  }

  private readBody(body: object): {
    message?: string | string[];
    errorCode?: string;
    fields?: { field: string; message: string }[];
  } {
    const source = body as Record<string, unknown>;
    return {
      message:
        typeof source.message === 'string' || Array.isArray(source.message)
          ? (source.message as string | string[])
          : undefined,
      errorCode:
        typeof source.errorCode === 'string' ? source.errorCode : undefined,
      fields: Array.isArray(source.fields)
        ? (source.fields as { field: string; message: string }[])
        : undefined,
    };
  }

  private logUnhandled(exception: unknown, request: Request): void {
    this.logger.error(
      `Unhandled exception on ${request.method} ${request.url.split('?', 1)[0]}`,
      exception instanceof Error ? exception.stack : String(exception),
    );
  }
}
