import { inspect } from 'node:util';
import { ConsoleLogger, LogLevel } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { QueryFailedError } from 'typeorm';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter';

export class SentryLogger extends ConsoleLogger {
  static readonly levels: LogLevel[] = ['log', 'error', 'warn', 'debug'];

  constructor() {
    super({ logLevels: SentryLogger.levels });
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    super.warn(
      this.withoutQueryValues(message),
      ...optionalParams.map((item) => this.withoutQueryValues(item)),
    );
  }

  error(rawMessage: unknown, ...rawParams: unknown[]): void {
    const message = this.withoutQueryValues(rawMessage);
    const optionalParams = rawParams.map((item) =>
      this.withoutQueryValues(item),
    );
    super.error(message, ...optionalParams);
    const context = optionalParams.at(-1);
    if (context === AllExceptionsFilter.name) return;
    const cause = [message, ...optionalParams].find(
      (item): item is Error => item instanceof Error,
    );
    const extra = [message, ...optionalParams].find(
      (item): item is Record<string, unknown> =>
        typeof item === 'object' &&
        item !== null &&
        !(item instanceof Error) &&
        !Array.isArray(item) &&
        (Object.getPrototypeOf(item) === Object.prototype ||
          Object.getPrototypeOf(item) === null),
    );
    if (cause) {
      Sentry.captureException(cause, { extra });
      return;
    }
    Sentry.captureMessage(
      typeof message === 'string' ? message : inspect(message),
      { level: 'error', extra },
    );
  }

  private withoutQueryValues(item: unknown): unknown {
    if (!(item instanceof QueryFailedError)) return item;

    const { code, constraint } = (item.driverError ?? {}) as {
      code?: string;
      constraint?: string;
    };
    const safe = new Error(
      `Query failed (code ${code ?? 'unknown'}, constraint ${constraint ?? 'none'})`,
    );
    safe.name = item.name;
    const frames = (item.stack ?? '')
      .split('\n')
      .filter((line) => /^\s+at /.test(line));
    safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n');
    return Object.assign(safe, { code, constraint });
  }
}
