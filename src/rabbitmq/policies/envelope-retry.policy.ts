import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { EnvelopeRetryDecision } from '../interfaces/envelope-retry-decision.interface';

@Injectable()
export class EnvelopeRetryPolicy {
  private readonly delays: number[];

  constructor(config: ConfigService) {
    this.delays =
      config.getOrThrow<AppConfig['rabbitmq']>('rabbitmq').retryDelaysMs;
  }

  decide(attempt: number, permanent: boolean): EnvelopeRetryDecision {
    if (permanent || attempt > this.delays.length) return { outcome: 'dead' };
    return { outcome: 'retry', delayMs: this.delays[attempt - 1] };
  }
}
