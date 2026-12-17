import {
  Audience,
  EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES,
  EntityKind,
  NotificationDefinition,
  NotificationEnvelope,
  assertPriority,
  byKey,
} from '../../contracts';
import { Injectable } from '@nestjs/common';
import { BaseValidationHandler } from '../../common/handlers/base-validation.handler';
import { InvalidEnvelopeException } from '../exceptions/invalid-envelope.exception';

@Injectable()
export class EnvelopeValidationHandler extends BaseValidationHandler {
  protected override createException(message: string): Error {
    return new InvalidEnvelopeException(message);
  }

  validateEnvelope(envelope: NotificationEnvelope): void {
    const definition = byKey(envelope.key);
    this.ensureKnownKey(definition, envelope.key);
    this.ensurePriority(envelope.settings.priority);
    this.ensureOccurredAt(envelope.occurredAt);
    this.ensureAudiencesDeclared(envelope, definition);
    this.ensureEntityIds(envelope, definition);
    this.ensureEmailAllowed(envelope, definition);
    this.ensurePersonalization(envelope, definition);
    this.ensureAttachmentsSize(envelope);
  }

  private ensureKnownKey(
    definition: NotificationDefinition | undefined,
    key: string,
  ): asserts definition is NotificationDefinition {
    if (!definition) {
      this.fail(`Unknown key: ${key}`);
    }
  }

  private ensurePriority(priority: number): void {
    try {
      assertPriority(priority);
    } catch {
      this.fail(`Priority out of range: ${priority}`);
    }
  }

  private ensureOccurredAt(occurredAt: string): void {
    this.validateDate(occurredAt, 'occurredAt');
  }

  private ensureAudiencesDeclared(
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
  ): void {
    for (const audience of Object.values(Audience)) {
      if (envelope.audiences[audience] && !definition.audiences[audience]) {
        this.fail(`Audience ${audience} is not declared by ${envelope.key}`);
      }
    }
  }

  private ensureEntityIds(
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
  ): void {
    for (const audience of Object.values(Audience)) {
      const block = envelope.audiences[audience];
      const declared = definition.audiences[audience];
      if (!block || !declared) continue;

      for (const group of block.inApp.groups) {
        this.ensureGroupEntities(
          Object.keys(group.entities) as EntityKind[],
          declared.inApp.entities,
          `Audience ${audience} of ${envelope.key}`,
        );
      }
    }
  }

  private ensureGroupEntities(
    given: EntityKind[],
    declared: readonly EntityKind[],
    subject: string,
  ): void {
    const missing = declared.find((kind) => !given.includes(kind));
    if (missing) {
      this.fail(`${subject} has a group missing the ${missing} entity id`);
    }
    const extra = given.find((kind) => !declared.includes(kind));
    if (extra) {
      this.fail(
        `${subject} has a group with the undeclared ${extra} entity id`,
      );
    }
  }

  private ensureEmailAllowed(
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
  ): void {
    for (const audience of Object.values(Audience)) {
      if (
        envelope.audiences[audience]?.email &&
        !definition.audiences[audience]?.email
      ) {
        this.fail(
          `Audience ${audience} of ${envelope.key} does not send email`,
        );
      }
    }
  }

  private ensurePersonalization(
    envelope: NotificationEnvelope,
    definition: NotificationDefinition,
  ): void {
    for (const audience of Object.values(Audience)) {
      const email = envelope.audiences[audience]?.email;
      const declared = definition.audiences[audience]?.email;
      if (!email || !declared) continue;

      const expectsPersonalization = declared.personalization !== undefined;
      for (const [index, personalization] of email.personalizations.entries()) {
        const hasValues = Object.keys(personalization.data).length > 1;
        if (hasValues !== expectsPersonalization) {
          this.fail(
            `Audience ${audience} of ${envelope.key}: personalization ${expectsPersonalization ? 'is required' : 'is not declared'} for entry ${index}`,
          );
        }
      }
    }
  }

  private ensureAttachmentsSize(envelope: NotificationEnvelope): void {
    for (const audience of Object.values(Audience)) {
      const email = envelope.audiences[audience]?.email;
      if (!email) continue;

      const attachmentBytes = (email.attachments ?? []).reduce(
        (total, attachment) =>
          total + Buffer.byteLength(attachment.content, 'base64'),
        0,
      );
      if (attachmentBytes > EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES) {
        this.fail(
          `Audience ${audience} of ${envelope.key}: attachments exceed ${EMAIL_ATTACHMENTS_MAX_TOTAL_BYTES} bytes`,
        );
      }
    }
  }
}
