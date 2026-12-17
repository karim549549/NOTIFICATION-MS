import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { AppConfig } from '../config/configuration';
import { OutboundBatch } from './entities/outbound-batch.entity';
import { DeliveryChannel } from './enums/delivery-channel.enum';
import { DeliveryStatus } from './enums/delivery-status.enum';
import { PermanentDeliveryException } from './exceptions/permanent-delivery.exception';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import { EmailTransport } from './integrations/email-transport';
import { DeliveryChannelPolicy } from './policies/delivery-channel.policy';
import { EmailSandboxPolicy } from './policies/email-sandbox.policy';
import { DeliveryFailureChange } from './interfaces/delivery-failure-change.interface';
import { EmailRecipient } from './interfaces/email-recipient.interface';
import { EmailSendResult } from './interfaces/email-send-result.interface';
import { NewOutboundBatch } from './interfaces/new-outbound-batch.interface';
@Injectable()
export class DeliveryService {
  private readonly maxAddressesPerBatch: number;

  constructor(
    config: ConfigService,
    private readonly batchQueryHandler: OutboundBatchQueryHandler,
    private readonly emailTransport: EmailTransport,
    private readonly sandboxPolicy: EmailSandboxPolicy,
    private readonly channelPolicy: DeliveryChannelPolicy,
    private readonly transactionManager: TransactionManager,
  ) {
    this.maxAddressesPerBatch =
      config.getOrThrow<AppConfig['sendgrid']>('sendgrid').maxAddressesPerBatch;
  }

  enqueueEmail(
    manager: EntityManager,
    requestId: string,
    priority: number,
    recipients: readonly EmailRecipient[],
    sendAt: Date | undefined,
    sandbox: boolean,
  ): Promise<void> {
    const status =
      this.sandboxPolicy.decide({ sandbox }).outcome === 'sandbox'
        ? DeliveryStatus.Sandboxed
        : undefined;

    const groups = new Map<string, EmailRecipient[]>();
    for (const recipient of recipients) {
      const due = recipient.sendAt ?? sendAt;
      const key = `${recipient.locale}|${due?.toISOString() ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), recipient]);
    }

    const batches = [...groups.values()].flatMap((group) =>
      this.cutByAddresses(group).map((chunk): NewOutboundBatch => ({
        requestId,
        channel: DeliveryChannel.Email,
        locale: group[0].locale,
        priority,
        nextAttemptAt: group[0].sendAt ?? sendAt,
        status,
        recipients: chunk.map(
          ({ address, name, cc, bcc, personalization }) => ({
            address,
            name,
            cc,
            bcc,
            personalization,
          }),
        ),
      })),
    );

    return this.batchQueryHandler.insertBatches(manager, batches);
  }

  dequeue(limit: number, leaseSeconds: number): Promise<OutboundBatch[]> {
    return this.batchQueryHandler.dequeue(
      this.channelPolicy.supportedChannels(),
      limit,
      leaseSeconds,
    );
  }

  send(batch: OutboundBatch): Promise<EmailSendResult> {
    if (this.channelPolicy.decide(batch.channel).outcome === 'unsupported') {
      throw new PermanentDeliveryException(
        `No transport for channel ${batch.channel}`,
      );
    }

    return this.emailTransport.send({
      batchId: batch.id,
      notificationKey: batch.request.key,
      audience: batch.request.audience,
      locale: batch.locale,
      data: batch.request.emailData,
      attachments: batch.request.emailAttachments ?? undefined,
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

  split(batch: OutboundBatch, reason: string): Promise<void> {
    const middle = Math.ceil(batch.recipients.length / 2);
    const halves = [
      batch.recipients.slice(0, middle),
      batch.recipients.slice(middle),
    ].map((recipients): NewOutboundBatch => ({
      requestId: batch.requestId,
      channel: batch.channel,
      locale: batch.locale,
      priority: batch.priority,
      recipients,
    }));

    return this.transactionManager.run(async (manager) => {
      const closed = await this.batchQueryHandler.markSplit(
        manager,
        batch.id,
        reason,
      );
      if (closed) {
        await this.batchQueryHandler.insertBatches(manager, halves);
      }
    });
  }

  private cutByAddresses(
    recipients: readonly EmailRecipient[],
  ): EmailRecipient[][] {
    const chunks: EmailRecipient[][] = [];
    let current: EmailRecipient[] = [];
    let addresses = 0;

    for (const recipient of recipients) {
      const weight =
        1 + (recipient.cc?.length ?? 0) + (recipient.bcc?.length ?? 0);
      if (
        current.length > 0 &&
        addresses + weight > this.maxAddressesPerBatch
      ) {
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
