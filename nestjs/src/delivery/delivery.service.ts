import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.types';
import { Channel } from '../contracts';
import { ClaimedBatch } from './entities/outbound-batch.table';
import { DeliveryStatus } from './enums/delivery-status.enum';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import {
  ChannelTransport,
  EmailTransport,
  PushTransport,
  SmsTransport,
  WhatsappTransport,
} from './integrations/transports';
import { DeliveryFailureChange } from './interfaces/delivery-failure-change.interface';
import { DeliveryRecipient } from './interfaces/delivery-recipient.interface';
import { EnqueueRequest } from './interfaces/enqueue-request.interface';
import { NewOutboundBatch } from './interfaces/new-outbound-batch.interface';
import { SendResult } from './interfaces/send-result.interface';

@Injectable()
export class DeliveryService {
  private readonly transports: Record<Channel, ChannelTransport>;

  constructor(
    private readonly batchQueryHandler: OutboundBatchQueryHandler,
    email: EmailTransport,
    sms: SmsTransport,
    whatsapp: WhatsappTransport,
    push: PushTransport,
  ) {
    this.transports = {
      [Channel.Email]: email,
      [Channel.Sms]: sms,
      [Channel.Whatsapp]: whatsapp,
      [Channel.Push]: push,
    };
  }

  enqueue(tx: Transaction, request: EnqueueRequest): Promise<void> {
    const { requestId, channel, priority, sendAt, sandbox } = request;
    const limit = this.transports[channel].maxRecipientsPerBatch;

    const groups = new Map<string, DeliveryRecipient[]>();
    for (const recipient of request.recipients) {
      const due = recipient.sendAt ?? sendAt;
      const key = `${recipient.locale}|${due?.toISOString() ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), recipient]);
    }

    const batches = [...groups.values()].flatMap((group) =>
      this.cutByAddresses(group, limit).map((chunk): NewOutboundBatch => ({
        requestId,
        channel,
        locale: group[0].locale,
        priority,
        nextAttemptAt: group[0].sendAt ?? sendAt,
        status: sandbox ? DeliveryStatus.Sandboxed : undefined,
        recipients: chunk.map(({ address, cc, bcc, personalization }) => ({
          address,
          cc,
          bcc,
          personalization,
        })),
      })),
    );

    return this.batchQueryHandler.insertBatches(tx, batches);
  }

  dequeue(limit: number, leaseSeconds: number): Promise<ClaimedBatch[]> {
    return this.batchQueryHandler.dequeue(
      Object.values(Channel),
      limit,
      leaseSeconds,
    );
  }

  send(batch: ClaimedBatch): Promise<SendResult> {
    return this.transports[batch.channel].send({
      batchId: batch.id,
      notificationKey: batch.request.key,
      audience: batch.request.audience,
      locale: batch.locale,
      data: batch.request.data,
      attachments: batch.request.attachments ?? undefined,
      recipients: batch.recipients,
    });
  }

  markSent(
    batchId: string,
    providerMessageId: string,
    sentAt: Date,
  ): Promise<boolean> {
    return this.batchQueryHandler.markSent(batchId, providerMessageId, sentAt);
  }

  recordFailure(
    batchId: string,
    change: DeliveryFailureChange,
  ): Promise<boolean> {
    return this.batchQueryHandler.recordFailure(batchId, change);
  }

  private cutByAddresses(
    recipients: readonly DeliveryRecipient[],
    limit: number,
  ): DeliveryRecipient[][] {
    const chunks: DeliveryRecipient[][] = [];
    let current: DeliveryRecipient[] = [];
    let addresses = 0;

    for (const recipient of recipients) {
      const weight =
        1 + (recipient.cc?.length ?? 0) + (recipient.bcc?.length ?? 0);
      if (current.length > 0 && addresses + weight > limit) {
        chunks.push(current);
        current = [];
        addresses = 0;
      }
      current.push(recipient);
      addresses += weight;
    }
    if (current.length > 0) chunks.push(current);

    return chunks;
  }
}
