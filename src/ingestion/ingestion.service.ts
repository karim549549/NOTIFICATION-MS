import {
  Audience,
  EntityKind,
  NotificationEnvelope,
  NotificationDefinition,
  NotificationKey,
  PreferenceChannel,
  byKey,
  togglableChannels,
} from '../contracts';
import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { DeliveryService } from '../delivery/delivery.service';
import { EmailRecipient } from '../delivery/interfaces/email-recipient.interface';
import { CreateNotificationRequestInput } from '../notifications/interfaces/create-notification-request.interface';
import { EmailData } from '../notifications/interfaces/notification-payloads.interface';
import { NotificationsService } from '../notifications/notifications.service';
import { PlatformService } from '../platform/platform.service';
import { PreferencesService } from '../preferences/preferences.service';
import { EnvelopeValidationHandler } from './handlers/envelope-validation.handler';

type AudienceBlock = NonNullable<NotificationEnvelope['audiences'][Audience]>;
type EnvelopeInAppGroup = AudienceBlock['inApp']['groups'][number];

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    private readonly validationHandler: EnvelopeValidationHandler,
    private readonly transactionManager: TransactionManager,
    private readonly notificationsService: NotificationsService,
    private readonly platformService: PlatformService,
    private readonly preferencesService: PreferencesService,
    private readonly deliveryService: DeliveryService,
  ) {}

  async ingest(envelope: NotificationEnvelope): Promise<void> {
    this.validationHandler.validateEnvelope(envelope);

    const definition = byKey(envelope.key) as NotificationDefinition;

    await this.transactionManager.run((manager) =>
      Promise.all(
        Object.values(Audience).map((audience) =>
          this.storeAudience(manager, envelope, definition, audience),
        ),
      ),
    );
  }

  private async storeAudience(
    manager: EntityManager,
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
    audience: Audience,
  ): Promise<void> {
    const block = envelope.audiences[audience];
    if (!block) return;

    const groups = await this.toInAppGroups(
      envelope,
      definition,
      audience,
      block.inApp.groups,
    );

    const emailRecipients = this.toEmailRecipients(block.email);

    if (groups.length === 0 && emailRecipients.length === 0) return;

    const requestId = await this.notificationsService.createRequest(
      manager,
      this.toRequestInput(envelope, audience, block),
    );
    if (requestId === null) {
      this.logger.log(
        `Skipped stored message ${envelope.messageId} for ${audience}`,
      );
      return;
    }

    await Promise.all(
      groups.map((group) =>
        this.platformService.createGroup(manager, {
          requestId,
          key: envelope.key as NotificationKey,
          category: definition.category,
          companyId: group.entities[EntityKind.Company] ?? null,
          entities: group.entities,
          userIds: group.recipients,
        }),
      ),
    );

    await this.deliveryService.enqueueEmail(
      manager,
      requestId,
      envelope.settings.priority,
      emailRecipients,
      block.email?.sendAt ? new Date(block.email.sendAt) : undefined,
      envelope.settings.sandbox,
    );
  }

  private async toInAppGroups(
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
    audience: Audience,
    groups: EnvelopeInAppGroup[],
  ): Promise<EnvelopeInAppGroup[]> {
    const seen = new Set<string>();
    const distinct = groups.map((group) => ({
      ...group,
      recipients: [...new Set(group.recipients)].filter((userId) => {
        if (seen.has(userId)) return false;
        seen.add(userId);
        return true;
      }),
    }));

    const canOptOut = togglableChannels(definition, audience).includes(
      PreferenceChannel.InApp,
    );
    const optedOut = await Promise.all(
      distinct.map((group) =>
        canOptOut && group.recipients.length > 0
          ? this.preferencesService.findOptedOutUserIds({
              userIds: group.recipients,
              companyId: group.entities[EntityKind.Company] ?? null,
              category: definition.category,
              notificationKey: envelope.key,
              channel: PreferenceChannel.InApp,
            })
          : Promise.resolve<string[]>([]),
      ),
    );

    return distinct
      .map((group, index) => {
        const excluded = new Set(optedOut[index]);
        return {
          ...group,
          recipients: group.recipients.filter(
            (userId) => !excluded.has(userId),
          ),
        };
      })
      .filter((group) => group.recipients.length > 0);
  }

  private toEmailRecipients(email: AudienceBlock['email']): EmailRecipient[] {
    return [
      ...new Map(
        (email?.personalizations ?? []).map((personalization) => {
          const { locale, ...values } = personalization.data;
          const address = personalization.to.trim().toLowerCase();
          return [
            address,
            {
              address,
              locale,
              cc: personalization.cc?.map((cc) => ({ address: cc })),
              bcc: personalization.bcc?.map((bcc) => ({ address: bcc })),
              personalization:
                Object.keys(values).length > 0 ? values : undefined,
              sendAt: personalization.sendAt
                ? new Date(personalization.sendAt)
                : undefined,
            },
          ] as const;
        }),
      ).values(),
    ];
  }

  private toRequestInput(
    envelope: NotificationEnvelope,
    audience: Audience,
    block: AudienceBlock,
  ): CreateNotificationRequestInput {
    return {
      messageId: envelope.messageId,
      audience,
      key: envelope.key as NotificationKey,
      emailData: (block.email?.data ?? {}) as EmailData,
      emailAttachments: block.email?.attachments ?? null,
      priority: envelope.settings.priority,
      occurredAt: new Date(envelope.occurredAt),
    };
  }
}
