import { NotificationDefinition } from './define';
import { EmailDelivery } from './email';
import { Audience, EntityKind } from './enums';
import { assertPriority, PRIORITY_DEFAULT } from './settings';

export type EnvelopeInAppGroup = {
  recipients: string[];
  entities: Partial<Record<EntityKind, string>>;
};

export type EnvelopeAudience = {
  inApp: { groups: EnvelopeInAppGroup[] };
  email?: EmailDelivery;
};

export type NotificationEnvelope = {
  messageId: string;
  key: string;
  occurredAt: string;
  settings: { priority: number; sandbox: boolean };
  audiences: Partial<Record<Audience, EnvelopeAudience>>;
};

export function buildEnvelope(
  definition: NotificationDefinition,
  input: {
    settings?: { priority?: number; sandbox?: boolean };
    audiences: NotificationEnvelope['audiences'];
  },
  context: { messageId: string; occurredAt: string },
): NotificationEnvelope {
  const priority =
    input.settings?.priority ??
    definition.settings?.priority ??
    PRIORITY_DEFAULT;
  assertPriority(priority);
  return {
    messageId: context.messageId,
    key: definition.key,
    occurredAt: context.occurredAt,
    settings: {
      priority,
      sandbox: input.settings?.sandbox ?? definition.settings?.sandbox ?? false,
    },
    audiences: input.audiences,
  };
}
