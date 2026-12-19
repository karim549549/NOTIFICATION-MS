import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ZodError } from 'zod';
import { AppConfig } from '../../config/configuration';
import { databaseErrorOf } from '../../database/database-error';
import { InvalidEnvelopeException } from '../../ingestion/exceptions/invalid-envelope.exception';
import { EnvelopeFailure } from '../interfaces/envelope-failure.interface';
import { EnvelopeRetryDecision } from '../interfaces/envelope-retry-decision.interface';

const PERMANENT_SQL_STATE = /^(22|23)/;

@Injectable()
export class EnvelopeRetryPolicy {
  private readonly delays: number[];

  constructor(config: ConfigService) {
    this.delays =
      config.getOrThrow<AppConfig['rabbitmq']>('rabbitmq').retryDelaysMs;
  }

  classify(error: unknown): EnvelopeFailure {
    if (error instanceof ZodError) {
      return { permanent: true, reason: 'schema-validation' };
    }
    const sqlState = databaseErrorOf(error)?.code;
    const permanent =
      error instanceof SyntaxError ||
      error instanceof InvalidEnvelopeException ||
      (sqlState !== undefined && PERMANENT_SQL_STATE.test(sqlState));
    return {
      permanent,
      reason: permanent ? 'permanent-failure' : 'intake-failure',
    };
  }

  decide(attempt: number, permanent: boolean): EnvelopeRetryDecision {
    if (permanent || attempt > this.delays.length) return { outcome: 'dead' };
    return { outcome: 'retry', delayMs: this.delays[attempt - 1] };
  }
}
