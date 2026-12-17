import { HttpException, HttpStatus } from '@nestjs/common';

export abstract class CustomHttpException extends HttpException {
  constructor(message: string, status: HttpStatus) {
    super(message, status);
  }

  abstract getErrorCode(): string;
}
