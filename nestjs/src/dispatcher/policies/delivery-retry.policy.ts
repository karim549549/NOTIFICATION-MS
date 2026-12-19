import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { DeliveryRetryDecision } from '../interfaces/delivery-retry-decision.interface';

@Injectable()
export class DeliveryRetryPolicy {
  private readonly settings: AppConfig['dispatcher'];

  constructor(config: ConfigService) {
    this.settings = config.getOrThrow<AppConfig['dispatcher']>('dispatcher');
  }

  decide(
    attempts: number,
    permanent: boolean,
    now: Date,
  ): DeliveryRetryDecision {
    const { retryMaxAttempts, retryBaseDelayMs, retryMaxDelayMs } =
      this.settings;
    if (permanent || attempts >= retryMaxAttempts) return { outcome: 'dead' };

    const delay = Math.min(
      retryBaseDelayMs * 2 ** (attempts - 1),
      retryMaxDelayMs,
    );
    return { outcome: 'retry', nextAttemptAt: new Date(now.getTime() + delay) };
  }
}
