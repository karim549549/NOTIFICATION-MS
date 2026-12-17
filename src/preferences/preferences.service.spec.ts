jest.mock('../contracts', () => {
  const actual =
    jest.requireActual<typeof import('../contracts')>('../contracts');
  return {
    __esModule: true,
    ...actual,
    notifications: [actual.eventCancelled],
  };
});
import * as contracts from '../contracts';
import { Category, PreferenceChannel, eventCancelled } from '../contracts';
import { Portal } from './interfaces/portal.type';
import { PreferencesService } from './preferences.service';
import { NotificationPreferenceQueryHandler } from './handlers/notification-preference-query.handler';
import { PreferenceValidationHandler } from './handlers/preference-validation.handler';
import { NotificationPreference } from './entities/notification-preference.entity';
import {
  ChannelNotTogglableException,
  NotificationNotAvailableException,
} from './exceptions/preference-exceptions';
describe('Preferences API', () => {
  const query: jest.Mocked<
    Pick<
      NotificationPreferenceQueryHandler,
      'findByScope' | 'upsert' | 'findOptedOutUserIds'
    >
  > = {
    findByScope: jest.fn(),
    upsert: jest.fn(),
    findOptedOutUserIds: jest.fn(),
  };
  const validation = new PreferenceValidationHandler();
  const service = new PreferencesService(
    query as unknown as NotificationPreferenceQueryHandler,
    validation,
  );
  const userId = '11111111-1111-4111-8111-111111111111';
  const now = new Date('2026-12-13T10:00:00Z');
  beforeEach(() => {
    jest.resetAllMocks();
    query.findByScope.mockResolvedValue([]);
    jest.useFakeTimers().setSystemTime(now);
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });
  it.each<Portal>(['jobseeker', 'company', 'admin'])(
    'derives the enabled settings for %s',
    async (portal) => {
      expect(await service.getSettings(userId, undefined, portal)).toEqual({
        success: true,
        data: [
          {
            group: Category.Events,
            groupEnabled: true,
            settings: [
              {
                notificationType: 'event_cancelled',
                emailEnabled: true,
                platformEnabled: true,
                supportsEmail: true,
                supportsPlatform: true,
              },
            ],
          },
        ],
        totalGroups: 1,
        userId,
      });
      expect(query.findByScope).toHaveBeenCalledWith({
        userId,
        companyId: null,
      });
    },
  );
  it('distinguishes disabled categories, disabled channels, and enabled overrides', async () => {
    const row = (
      notificationKey: string | null,
      channel: PreferenceChannel | null,
      enabled: boolean,
    ): NotificationPreference =>
      Object.assign(new NotificationPreference(), {
        userId,
        companyId: userId,
        category: Category.Events,
        notificationKey,
        channel,
        enabled,
      });
    query.findByScope.mockResolvedValue([
      row(null, null, false),
      row('event_cancelled', PreferenceChannel.Email, false),
      row('event_cancelled', PreferenceChannel.InApp, true),
    ]);
    expect(await service.getSettings(userId, userId, 'company')).toEqual({
      success: true,
      data: [
        {
          group: Category.Events,
          groupEnabled: false,
          settings: [
            {
              notificationType: 'event_cancelled',
              emailEnabled: false,
              platformEnabled: true,
              supportsEmail: true,
              supportsPlatform: true,
            },
          ],
        },
      ],
      totalGroups: 1,
      companyId: userId,
      userId,
    });
    expect(query.findByScope).toHaveBeenCalledWith({
      userId,
      companyId: userId,
    });
  });
  it('omits notifications with no optional channels', async () => {
    jest.spyOn(contracts, 'togglableChannels').mockReturnValue([]);
    expect(await service.getSettings(userId, undefined, 'admin')).toEqual({
      success: true,
      data: [],
      totalGroups: 0,
      userId,
    });
  });
  it('combines multiple definitions in one category', async () => {
    jest.replaceProperty(contracts, 'notifications', [
      eventCancelled,
      eventCancelled,
    ] as unknown as typeof contracts.notifications);
    const result = await service.getSettings(userId, undefined, 'jobseeker');
    expect(result.totalGroups).toBe(1);
    expect(result.data[0].settings).toEqual([
      {
        notificationType: 'event_cancelled',
        emailEnabled: true,
        platformEnabled: true,
        supportsEmail: true,
        supportsPlatform: true,
      },
      {
        notificationType: 'event_cancelled',
        emailEnabled: true,
        platformEnabled: true,
        supportsEmail: true,
        supportsPlatform: true,
      },
    ]);
  });
  it.each([PreferenceChannel.Email, PreferenceChannel.InApp])(
    'marks unsupported channels false when only %s is optional',
    async (channel) => {
      jest.spyOn(contracts, 'togglableChannels').mockReturnValue([channel]);
      const result = await service.getSettings(userId, undefined, 'admin');
      expect(result.data[0].settings).toEqual([
        {
          notificationType: 'event_cancelled',
          emailEnabled: channel === PreferenceChannel.Email,
          platformEnabled: channel === PreferenceChannel.InApp,
          supportsEmail: channel === PreferenceChannel.Email,
          supportsPlatform: channel === PreferenceChannel.InApp,
        },
      ]);
    },
  );
  it('forwards opt-out reads without altering scope', async () => {
    const input = {
      userIds: ['u'],
      companyId: null,
      category: Category.Events,
      notificationKey: 'event_cancelled',
      channel: PreferenceChannel.InApp,
    };
    query.findOptedOutUserIds.mockResolvedValue(['u']);
    expect(await service.findOptedOutUserIds(input)).toEqual(['u']);
    expect(query.findOptedOutUserIds).toHaveBeenCalledWith(input);
  });
  it.each([true, false])('saves category switch %s', async (enabled) => {
    expect(
      await service.updateGroup(
        userId,
        userId,
        'company',
        Category.Events,
        enabled,
      ),
    ).toEqual({
      message: 'events group settings updated successfully',
      updatedAt: now.toISOString(),
    });
    expect(query.upsert).toHaveBeenCalledWith({
      userId,
      companyId: userId,
      category: Category.Events,
      notificationKey: null,
      channel: null,
      enabled,
    });
  });
  it.each([
    { emailEnabled: false },
    { platformEnabled: true },
    { emailEnabled: true, platformEnabled: false },
    {},
  ])('updates only channels provided in %j', async (changes) => {
    expect(
      await service.updateSetting(
        userId,
        undefined,
        'jobseeker',
        Category.Events,
        'event_cancelled',
        changes,
      ),
    ).toEqual({
      message:
        'Notification setting events/event_cancelled updated successfully',
      updatedAt: now.toISOString(),
    });
    const expected = [];
    if (changes.emailEnabled !== undefined)
      expected.push([
        {
          userId,
          companyId: null,
          category: Category.Events,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.Email,
          enabled: changes.emailEnabled,
        },
      ]);
    if (changes.platformEnabled !== undefined)
      expected.push([
        {
          userId,
          companyId: null,
          category: Category.Events,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.InApp,
          enabled: changes.platformEnabled,
        },
      ]);
    expect(query.upsert.mock.calls).toEqual(expected);
  });
  it('validates all requested channels before saving either', async () => {
    jest
      .spyOn(validation, 'validateChannelToggle')
      .mockImplementation((_audience, _category, _definition, key, channel) => {
        if (channel === PreferenceChannel.InApp)
          throw new ChannelNotTogglableException(key, channel);
      });
    await expect(
      service.updateSetting(
        userId,
        undefined,
        'admin',
        Category.Events,
        'event_cancelled',
        { emailEnabled: false, platformEnabled: false },
      ),
    ).rejects.toBeInstanceOf(ChannelNotTogglableException);
    expect(query.upsert).not.toHaveBeenCalled();
  });
  it('refuses an unavailable category before saving', async () => {
    await expect(
      service.updateGroup(
        userId,
        undefined,
        'admin',
        'missing' as Category,
        false,
      ),
    ).rejects.toBeInstanceOf(NotificationNotAvailableException);
    expect(query.upsert).not.toHaveBeenCalled();
  });
  it.each(['menu', 'optouts', 'group', 'setting'] as const)(
    'propagates %s database failures',
    async (operation) => {
      const error = new Error('database unavailable');
      query.findByScope.mockRejectedValue(error);
      query.findOptedOutUserIds.mockRejectedValue(error);
      query.upsert.mockRejectedValue(error);
      const calls = {
        menu: () => service.getSettings(userId, undefined, 'admin'),
        optouts: () =>
          service.findOptedOutUserIds({
            userIds: [],
            companyId: null,
            category: Category.Events,
            notificationKey: 'event_cancelled',
            channel: PreferenceChannel.Email,
          }),
        group: () =>
          service.updateGroup(
            userId,
            undefined,
            'admin',
            Category.Events,
            false,
          ),
        setting: () =>
          service.updateSetting(
            userId,
            undefined,
            'admin',
            Category.Events,
            'event_cancelled',
            { emailEnabled: false },
          ),
      };
      await expect(calls[operation]()).rejects.toBe(error);
    },
  );
});
