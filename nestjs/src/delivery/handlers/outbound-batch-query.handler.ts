import { InjectDrizzle } from '@nestjs/drizzle';
import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { Channel } from '../../contracts';
import type { Database, Transaction } from '../../database/database.types';
import { notificationRequests } from '../../notifications/entities/notification-request.table';
import {
  ClaimedBatch,
  outboundBatches,
} from '../entities/outbound-batch.table';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { DeliveryFailureChange } from '../interfaces/delivery-failure-change.interface';
import { NewOutboundBatch } from '../interfaces/new-outbound-batch.interface';

@Injectable()
export class OutboundBatchQueryHandler {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insertBatches(
    tx: Transaction,
    batches: readonly NewOutboundBatch[],
  ): Promise<void> {
    if (batches.length === 0) return;

    await tx.insert(outboundBatches).values([...batches]);
  }

  async dequeue(
    channels: Channel[],
    limit: number,
    leaseSeconds: number,
  ): Promise<ClaimedBatch[]> {
    const due = this.db.$with('due').as(
      this.db
        .select({ id: outboundBatches.id })
        .from(outboundBatches)
        .where(
          and(
            inArray(outboundBatches.channel, channels),
            or(
              and(
                eq(outboundBatches.status, DeliveryStatus.Pending),
                lte(outboundBatches.nextAttemptAt, sql`now()`),
              ),
              and(
                eq(outboundBatches.status, DeliveryStatus.Sending),
                lt(outboundBatches.lockedUntil, sql`now()`),
              ),
            ),
          ),
        )
        .orderBy(
          desc(outboundBatches.priority),
          asc(outboundBatches.nextAttemptAt),
        )
        .limit(limit)
        .for('update', { skipLocked: true }),
    );

    const claimed = await this.db
      .with(due)
      .update(outboundBatches)
      .set({
        status: DeliveryStatus.Sending,
        attempts: sql`${outboundBatches.attempts} + 1`,
        lockedUntil: sql`now() + make_interval(secs => ${leaseSeconds})`,
      })
      .from(due)
      .where(eq(outboundBatches.id, due.id))
      .returning({ id: outboundBatches.id });

    if (claimed.length === 0) return [];

    const rows = await this.db
      .select()
      .from(outboundBatches)
      .innerJoin(
        notificationRequests,
        eq(outboundBatches.requestId, notificationRequests.id),
      )
      .where(
        inArray(
          outboundBatches.id,
          claimed.map((row) => row.id),
        ),
      );
    return rows.map((row) => ({
      ...row.outbound_batch,
      request: row.notification_request,
    }));
  }

  async markSent(
    batchId: string,
    providerMessageId: string,
    sentAt: Date,
  ): Promise<boolean> {
    const rows = await this.db
      .update(outboundBatches)
      .set({
        status: DeliveryStatus.Sent,
        providerMessageId,
        sentAt,
        lockedUntil: null,
        lastError: null,
      })
      .where(this.stillSending(batchId))
      .returning({ id: outboundBatches.id });
    return rows.length > 0;
  }

  async recordFailure(
    batchId: string,
    change: DeliveryFailureChange,
  ): Promise<boolean> {
    const rows = await this.db
      .update(outboundBatches)
      .set({
        status: change.status,
        nextAttemptAt: change.nextAttemptAt,
        lastError: change.lastError,
        lockedUntil: null,
      })
      .where(this.stillSending(batchId))
      .returning({ id: outboundBatches.id });
    return rows.length > 0;
  }

  private stillSending(batchId: string) {
    return and(
      eq(outboundBatches.id, batchId),
      eq(outboundBatches.status, DeliveryStatus.Sending),
    );
  }
}
