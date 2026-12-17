import { setTimeout as delay } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { DeliveryService } from '../delivery/delivery.service';
import { OutboundBatch } from '../delivery/entities/outbound-batch.entity';
import { DeliveryStatus } from '../delivery/enums/delivery-status.enum';
import { BatchRejectedException } from '../delivery/exceptions/batch-rejected.exception';
import { PermanentDeliveryException } from '../delivery/exceptions/permanent-delivery.exception';
import { EmailSendResult } from '../delivery/interfaces/email-send-result.interface';
import { DeliveryRetryPolicy } from './policies/delivery-retry.policy';

@Injectable()
export class DispatcherService {
  private readonly logger = new Logger(DispatcherService.name);
  private readonly settings: AppConfig['dispatcher'];

  constructor(
    config: ConfigService,
    private readonly deliveryService: DeliveryService,
    private readonly retryPolicy: DeliveryRetryPolicy,
  ) {
    this.settings = config.getOrThrow<AppConfig['dispatcher']>('dispatcher');
  }

  async processBatch(): Promise<number> {
    const batches = await this.deliveryService.dequeue(
      this.settings.batchSize,
      this.settings.leaseSeconds,
    );

    await Promise.all(
      batches.map((batch) =>
        this.deliver(batch).catch((error: unknown) =>
          this.logger.error('Batch outcome could not be recorded', error, {
            batchId: batch.id,
            requestId: batch.requestId,
          }),
        ),
      ),
    );

    return batches.length;
  }

  private async deliver(batch: OutboundBatch): Promise<void> {
    let result: EmailSendResult;
    try {
      result = await this.deliveryService.send(batch);
    } catch (error) {
      await this.handleSendFailure(batch, error);
      return;
    }
    await this.recordSent(batch, result.providerMessageId, new Date(), 1);
  }

  private async recordSent(
    batch: OutboundBatch,
    providerMessageId: string,
    sentAt: Date,
    attempt: number,
  ): Promise<void> {
    try {
      await this.deliveryService.markSent(batch.id, providerMessageId, sentAt);
    } catch (error) {
      if (attempt >= this.settings.recordSentAttempts) {
        this.logger.error('Sent batch could not be recorded', error, {
          batchId: batch.id,
          requestId: batch.requestId,
          providerMessageId,
        });
        return;
      }
      await delay(1000 * attempt);
      await this.recordSent(batch, providerMessageId, sentAt, attempt + 1);
    }
  }

  private async handleSendFailure(
    batch: OutboundBatch,
    error: unknown,
  ): Promise<void> {
    const reason = error instanceof Error ? error.message : String(error);

    if (
      error instanceof BatchRejectedException &&
      batch.recipients.length > 1
    ) {
      await this.deliveryService.split(batch, reason);
      return;
    }

    const now = new Date();
    const decision = this.retryPolicy.decide(
      batch.attempts,
      error instanceof PermanentDeliveryException,
      now,
    );

    await this.deliveryService.recordFailure(batch.id, {
      status:
        decision.outcome === 'retry'
          ? DeliveryStatus.Pending
          : DeliveryStatus.Dead,
      nextAttemptAt:
        decision.outcome === 'retry' ? decision.nextAttemptAt : now,
      lastError: reason,
    });
    if (decision.outcome === 'dead') {
      this.logger.error('Delivery batch is dead', error, {
        batchId: batch.id,
        requestId: batch.requestId,
        attempts: batch.attempts,
        reason,
      });
    }
  }
}
