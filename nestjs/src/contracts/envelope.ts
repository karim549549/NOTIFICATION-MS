import { NotificationDefinition } from './define';
import { AudienceMessage } from './message';
import { Audience } from './enums';
import { assertPriority, PRIORITY_DEFAULT } from './settings';

export type NotificationEnvelope = {
  messageId: string;
  key: string;
  occurredAt: string;
  settings: { priority: number; sandbox: boolean };
  audiences: Partial<Record<Audience, AudienceMessage>>;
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
