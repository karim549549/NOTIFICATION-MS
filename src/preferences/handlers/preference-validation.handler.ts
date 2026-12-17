import {
  Audience,
  Category,
  NotificationDefinition,
  PreferenceChannel,
  notifications,
  togglableChannels,
} from '../../contracts';
import { Injectable } from '@nestjs/common';
import { BaseValidationHandler } from '../../common/handlers/base-validation.handler';
import {
  ChannelNotTogglableException,
  MandatoryNotificationException,
  NotificationNotAvailableException,
} from '../exceptions/preference-exceptions';

@Injectable()
export class PreferenceValidationHandler extends BaseValidationHandler {
  validateCategoryToggle(audience: Audience, category: Category): void {
    this.ensureCategoryAvailable(audience, category);
  }

  validateChannelToggle(
    audience: Audience,
    category: Category,
    definition: NotificationDefinition | undefined,
    notificationKey: string,
    channel: PreferenceChannel,
  ): void {
    this.ensureDeclaredFor(definition, audience, notificationKey);
    this.ensureInCategory(definition, category, notificationKey);
    this.ensureNotMandatory(definition, audience, notificationKey);
    this.ensureChannelTogglable(definition, audience, notificationKey, channel);
  }

  private ensureCategoryAvailable(
    audience: Audience,
    category: Category,
  ): void {
    const isAvailable = notifications.some(
      (definition) =>
        definition.category === category &&
        togglableChannels(definition, audience).length > 0,
    );
    if (!isAvailable) {
      throw new NotificationNotAvailableException(`Category ${category}`);
    }
  }

  private ensureDeclaredFor(
    definition: NotificationDefinition | undefined,
    audience: Audience,
    notificationKey: string,
  ): asserts definition is NotificationDefinition {
    if (!definition?.audiences[audience]) {
      throw new NotificationNotAvailableException(
        `Notification ${notificationKey}`,
      );
    }
  }

  private ensureInCategory(
    definition: NotificationDefinition,
    category: Category,
    notificationKey: string,
  ): void {
    if (definition.category !== category) {
      throw new NotificationNotAvailableException(
        `Notification ${notificationKey} in category ${category}`,
      );
    }
  }

  private ensureNotMandatory(
    definition: NotificationDefinition,
    audience: Audience,
    notificationKey: string,
  ): void {
    if (togglableChannels(definition, audience).length === 0) {
      throw new MandatoryNotificationException(notificationKey);
    }
  }

  private ensureChannelTogglable(
    definition: NotificationDefinition,
    audience: Audience,
    notificationKey: string,
    channel: PreferenceChannel,
  ): void {
    if (!togglableChannels(definition, audience).includes(channel)) {
      throw new ChannelNotTogglableException(notificationKey, channel);
    }
  }
}
