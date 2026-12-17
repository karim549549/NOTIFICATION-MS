import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js';
import { BaseQueryHandler } from '../../common/handlers/base-query.handler';
import { OutboundBatch } from '../entities/outbound-batch.entity';
import { DeliveryChannel } from '../enums/delivery-channel.enum';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { DeliveryFailureChange } from '../interfaces/delivery-failure-change.interface';
import { NewOutboundBatch } from '../interfaces/new-outbound-batch.interface';

@Injectable()
export class OutboundBatchQueryHandler extends BaseQueryHandler {
  constructor(
    @InjectRepository(OutboundBatch)
    private readonly batchRepository: Repository<OutboundBatch>,
  ) {
    super();
  }

  async insertBatches(
    manager: EntityManager,
    batches: readonly NewOutboundBatch[],
  ): Promise<void> {
    if (batches.length === 0) return;

    await manager
      .createQueryBuilder()
      .insert()
      .into(OutboundBatch)
      .values(
        batches.map((batch) => ({
          ...batch,
        })) as QueryDeepPartialEntity<OutboundBatch>[],
      )
      .execute();
  }

  async markSplit(
    manager: EntityManager,
    batchId: string,
    reason: string,
  ): Promise<boolean> {
    const result = await manager.update(
      OutboundBatch,
      { id: batchId, status: DeliveryStatus.Sending },
      { status: DeliveryStatus.Split, lastError: reason, lockedUntil: null },
    );
    return (result.affected ?? 0) > 0;
  }

  async dequeue(
    channels: DeliveryChannel[],
    limit: number,
    leaseSeconds: number,
  ): Promise<OutboundBatch[]> {
    const [dequeued] = (await this.batchRepository.query(
      `
      UPDATE "outbound_batch" AS b
         SET "status" = $1,
             "attempts" = b."attempts" + 1,
             "locked_until" = now() + make_interval(secs => $2),
             "updated_at" = now()
        FROM (
          SELECT "id" FROM "outbound_batch"
           WHERE "channel" = ANY($3)
             AND (
               ("status" = $4 AND "next_attempt_at" <= now())
               OR ("status" = $1 AND "locked_until" < now())
             )
           ORDER BY "priority" DESC, "next_attempt_at"
           LIMIT $5
             FOR UPDATE SKIP LOCKED
        ) AS due
       WHERE b."id" = due."id"
      RETURNING b."id"
      `,
      [
        DeliveryStatus.Sending,
        leaseSeconds,
        channels,
        DeliveryStatus.Pending,
        limit,
      ],
    )) as [{ id: string }[], number];

    if (dequeued.length === 0) return [];

    return this.batchRepository.find({
      where: { id: In(dequeued.map((row) => row.id)) },
      relations: { request: true },
    });
  }

  async markSent(
    batchId: string,
    providerMessageId: string,
    sentAt: Date,
  ): Promise<boolean> {
    const result = await this.batchRepository.update(
      { id: batchId, status: DeliveryStatus.Sending },
      {
        status: DeliveryStatus.Sent,
        providerMessageId,
        sentAt,
        lockedUntil: null,
        lastError: null,
      },
    );
    return (result.affected ?? 0) > 0;
  }

  async recordFailure(
    batchId: string,
    change: DeliveryFailureChange,
  ): Promise<boolean> {
    const result = await this.batchRepository.update(
      { id: batchId, status: DeliveryStatus.Sending },
      {
        status: change.status,
        nextAttemptAt: change.nextAttemptAt,
        lastError: change.lastError,
        lockedUntil: null,
      },
    );
    return (result.affected ?? 0) > 0;
  }
}
