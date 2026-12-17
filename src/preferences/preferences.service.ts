import { Portal } from './interfaces/portal.type';
import {
  Audience,
  Category,
  PreferenceChannel,
  byKey,
  notifications,
  togglableChannels,
} from '../contracts';
import { Injectable } from '@nestjs/common';
import {
  GetSettingsResponseDto,
  SettingUpdateResponseDto,
  UpdateNotificationSettingDto,
} from './dto/notification-settings.dto';
import { NotificationPreference } from './entities/notification-preference.entity';
import { NotificationPreferenceQueryHandler } from './handlers/notification-preference-query.handler';
import { PreferenceValidationHandler } from './handlers/preference-validation.handler';
import { OptedOutUsersQuery } from './interfaces/opted-out-users-query.interface';
import {
  PreferenceMenuCategory,
  PreferenceMenuItem,
} from './interfaces/preference-menu.interface';
import { PreferenceScope } from './interfaces/preference-scope.interface';

const AUDIENCE_BY_PORTAL: Readonly<Record<Portal, Audience>> = {
  jobseeker: Audience.JobSeeker,
  company: Audience.Company,
  admin: Audience.Admin,
};

@Injectable()
export class PreferencesService {
  constructor(
    private readonly preferenceQueryHandler: NotificationPreferenceQueryHandler,
    private readonly validationHandler: PreferenceValidationHandler,
  ) {}

  findOptedOutUserIds(query: OptedOutUsersQuery): Promise<string[]> {
    return this.preferenceQueryHandler.findOptedOutUserIds(query);
  }

  async getSettings(
    userId: string,
    companyId: string | undefined,
    portal: Portal,
  ): Promise<GetSettingsResponseDto> {
    const menu = await this.getMenu(
      this.scopeOf(userId, companyId),
      AUDIENCE_BY_PORTAL[portal],
    );
    return {
      success: true,
      data: menu.map((category) => ({
        group: category.category,
        groupEnabled: category.enabled,
        settings: category.items.map((item) => ({
          notificationType: item.notificationKey,
          emailEnabled: item.channels[PreferenceChannel.Email] ?? false,
          platformEnabled: item.channels[PreferenceChannel.InApp] ?? false,
          supportsEmail: PreferenceChannel.Email in item.channels,
          supportsPlatform: PreferenceChannel.InApp in item.channels,
        })),
      })),
      totalGroups: menu.length,
      ...(companyId ? { companyId } : {}),
      userId,
    };
  }

  async updateGroup(
    userId: string,
    companyId: string | undefined,
    portal: Portal,
    category: Category,
    enabled: boolean,
  ): Promise<SettingUpdateResponseDto> {
    this.validationHandler.validateCategoryToggle(
      AUDIENCE_BY_PORTAL[portal],
      category,
    );
    await this.preferenceQueryHandler.upsert({
      ...this.scopeOf(userId, companyId),
      category,
      notificationKey: null,
      channel: null,
      enabled,
    });
    return {
      message: `${category} group settings updated successfully`,
      updatedAt: new Date().toISOString(),
    };
  }

  async updateSetting(
    userId: string,
    companyId: string | undefined,
    portal: Portal,
    category: Category,
    notificationKey: string,
    changes: UpdateNotificationSettingDto,
  ): Promise<SettingUpdateResponseDto> {
    const audience = AUDIENCE_BY_PORTAL[portal];
    const scope = this.scopeOf(userId, companyId);
    const requested: [PreferenceChannel, boolean][] = [];
    if (changes.emailEnabled !== undefined) {
      requested.push([PreferenceChannel.Email, changes.emailEnabled]);
    }
    if (changes.platformEnabled !== undefined) {
      requested.push([PreferenceChannel.InApp, changes.platformEnabled]);
    }

    for (const [channel] of requested) {
      this.validationHandler.validateChannelToggle(
        audience,
        category,
        byKey(notificationKey),
        notificationKey,
        channel,
      );
    }
    await Promise.all(
      requested.map(([channel, enabled]) =>
        this.preferenceQueryHandler.upsert({
          ...scope,
          category,
          notificationKey,
          channel,
          enabled,
        }),
      ),
    );
    return {
      message: `Notification setting ${category}/${notificationKey} updated successfully`,
      updatedAt: new Date().toISOString(),
    };
  }

  private async getMenu(
    scope: PreferenceScope,
    audience: Audience,
  ): Promise<PreferenceMenuCategory[]> {
    const stored = await this.preferenceQueryHandler.findByScope(scope);
    const disabled = stored.filter((preference) => !preference.enabled);
    return this.buildMenu(audience, disabled);
  }

  private scopeOf(
    userId: string,
    companyId: string | undefined,
  ): PreferenceScope {
    return { userId, companyId: companyId ?? null };
  }

  private buildMenu(
    audience: Audience,
    disabled: NotificationPreference[],
  ): PreferenceMenuCategory[] {
    const disabledCategories = new Set(
      disabled
        .filter((preference) => preference.notificationKey === null)
        .map((preference) => preference.category),
    );
    const disabledChannels = new Set(
      disabled
        .filter((preference) => preference.notificationKey !== null)
        .map(
          (preference) => `${preference.notificationKey}:${preference.channel}`,
        ),
    );

    const itemsByCategory = new Map<Category, PreferenceMenuItem[]>();
    for (const definition of notifications) {
      const channels = togglableChannels(definition, audience);
      if (channels.length === 0) continue;
      const items = itemsByCategory.get(definition.category) ?? [];
      items.push({
        notificationKey: definition.key,
        channels: Object.fromEntries(
          channels.map((channel) => [
            channel,
            !disabledChannels.has(`${definition.key}:${channel}`),
          ]),
        ),
      });
      itemsByCategory.set(definition.category, items);
    }

    return [...itemsByCategory].map(([category, items]) => ({
      category,
      enabled: !disabledCategories.has(category),
      items,
    }));
  }
}
