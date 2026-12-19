import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export abstract class BaseValidationHandler {
  protected readonly logger = new Logger(this.constructor.name);

  protected abstract createException(message: string): Error;

  protected fail(message: string): never {
    throw this.createException(message);
  }

  protected validateRequired<T>(
    value: T | null | undefined,
    fieldName: string,
  ): asserts value is NonNullable<T> {
    const isEmptyText = typeof value === 'string' && value.length === 0;
    if (value === null || value === undefined || isEmptyText) {
      this.fail(`${fieldName} is required`);
    }
  }

  protected validateDate(value: string, fieldName: string): void {
    if (Number.isNaN(new Date(value).getTime())) {
      this.fail(`Invalid ${fieldName}: ${value}`);
    }
  }
}
