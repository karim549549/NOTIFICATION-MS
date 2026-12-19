import { Injectable, Logger } from '@nestjs/common';
import type { Transaction } from '../database/database.types';
import { TransactionManager } from '../common/services/transaction-manager.service';
import {
  Audience,
  Channel,
  NotificationEnvelope,
  NotificationKey,
  Recipient,
} from '../contracts';
import { DeliveryService } from '../delivery/delivery.service';
import { DeliveryRecipient } from '../delivery/interfaces/delivery-recipient.interface';
import { NotificationData } from '../notifications/interfaces/notification-payloads.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { EnvelopeValidationHandler } from './handlers/envelope-validation.handler';

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    private readonly validationHandler: EnvelopeValidationHandler,
    private readonly transactionManager: TransactionManager,
    private readonly notificationsService: NotificationsService,
    private readonly deliveryService: DeliveryService,
  ) {}

  async ingest(envelope: NotificationEnvelope): Promise<void> {
    this.validationHandler.validateEnvelope(envelope);

    await this.transactionManager.run((tx) =>
      Promise.all(
        Object.values(Audience).map((audience) =>
          this.storeAudience(tx, envelope, audience),
        ),
      ),
    );
  }

  private async storeAudience(
    tx: Transaction,
    envelope: NotificationEnvelope,
    audience: Audience,
  ): Promise<void> {
    const message = envelope.audiences[audience];
    if (!message) return;

    const deliveries = Object.values(Channel)
      .map((channel) => ({
        channel,
        recipients: this.toRecipients(channel, message.recipients[channel]),
      }))
      .filter(({ recipients }) => recipients.length > 0);
    if (deliveries.length === 0) return;

    const requestId = await this.notificationsService.createRequest(tx, {
      messageId: envelope.messageId,
      audience,
      key: envelope.key as NotificationKey,
      data: message.data as NotificationData,
      attachments: message.attachments ?? null,
      priority: envelope.settings.priority,
      occurredAt: new Date(envelope.occurredAt),
    });
    if (requestId === null) {
      this.logger.log(
        `Skipped stored message ${envelope.messageId} for ${audience}`,
      );
      return;
    }

    await Promise.all(
      deliveries.map(({ channel, recipients }) =>
        this.deliveryService.enqueue(tx, {
          requestId,
          channel,
          recipients,
          priority: envelope.settings.priority,
          sendAt: message.sendAt ? new Date(message.sendAt) : undefined,
          sandbox: envelope.settings.sandbox,
        }),
      ),
    );
  }

  private toRecipients(
    channel: Channel,
    recipients: readonly Recipient[] = [],
  ): DeliveryRecipient[] {
    const unique = new Map<string, DeliveryRecipient>();
    for (const recipient of recipients) {
      const to = recipient.to.trim();
      const address = channel === Channel.Email ? to.toLowerCase() : to;
      unique.set(address, {
        address,
        locale: recipient.locale,
        cc: recipient.cc?.map((cc) => ({ address: cc })),
        bcc: recipient.bcc?.map((bcc) => ({ address: bcc })),
        personalization: recipient.data,
        sendAt: recipient.sendAt ? new Date(recipient.sendAt) : undefined,
      });
    }
    return [...unique.values()];
  }
}
