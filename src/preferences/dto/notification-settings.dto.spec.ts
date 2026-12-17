import {
  GetSettingsResponseSchema,
  SettingUpdateResponseSchema,
  GetSettingsParamSchema,
  GetSettingsQuerySchema,
  SettingsCallerQuerySchema,
  SettingsGroupParamSchema,
  SettingsTypeParamSchema,
  UpdateGroupSettingsSchema,
  UpdateNotificationSettingSchema,
} from './notification-settings.dto';

describe('Settings DTO validation', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  it('validates settings route inputs', () => {
    expect(
      SettingsCallerQuerySchema.parse({
        userId,
        portal: 'company',
        companyId: userId,
      }),
    ).toEqual({ userId, portal: 'company', companyId: userId });
    expect(GetSettingsParamSchema.parse({ userId })).toEqual({ userId });
    expect(GetSettingsQuerySchema.parse({ portal: 'admin' })).toEqual({
      portal: 'admin',
    });
    expect(SettingsGroupParamSchema.parse({ group: 'events' })).toEqual({
      group: 'events',
    });
    expect(
      SettingsTypeParamSchema.parse({
        group: 'events',
        type: 'event_cancelled',
      }),
    ).toEqual({ group: 'events', type: 'event_cancelled' });
    expect(UpdateGroupSettingsSchema.parse({ enabled: false })).toEqual({
      enabled: false,
    });
    expect(
      UpdateNotificationSettingSchema.parse({ emailEnabled: false }),
    ).toEqual({ emailEnabled: false });
  });
  it.each([
    { userId: 'bad', portal: 'admin' },
    { userId, portal: 'other' },
    { userId, portal: 'company', companyId: 'bad' },
    { userId },
  ])('rejects malformed caller %j', (input) =>
    expect(SettingsCallerQuerySchema.safeParse(input).success).toBe(false),
  );
  it.each([
    { group: 'unknown', type: 'event_cancelled' },
    { group: 'events', type: '' },
  ])('rejects malformed settings path %j', (input) =>
    expect(SettingsTypeParamSchema.safeParse(input).success).toBe(false),
  );
  it.each([{ enabled: 'false' }, {}, { enabled: 0 }])(
    'rejects malformed category switch %j',
    (input) =>
      expect(UpdateGroupSettingsSchema.safeParse(input).success).toBe(false),
  );
  it.each([{ emailEnabled: 'false' }, { platformEnabled: 0 }])(
    'rejects malformed channel switch %j',
    (input) =>
      expect(UpdateNotificationSettingSchema.safeParse(input).success).toBe(
        false,
      ),
  );

  it('accepts the settings menu and timestamped update responses', () => {
    const result = {
      success: true,
      data: [
        {
          group: 'events',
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
      userId,
      companyId: userId,
    };
    expect(GetSettingsResponseSchema.parse(result)).toEqual(result);
    const updated = {
      message: 'Updated',
      updatedAt: '2026-12-13T10:00:00.000Z',
    };
    expect(SettingUpdateResponseSchema.parse(updated)).toEqual(updated);
    expect(SettingUpdateResponseSchema.parse({ message: 'Updated' })).toEqual({
      message: 'Updated',
    });
  });
  it.each([
    { totalGroups: -1 },
    { totalGroups: 1.5 },
    { userId: 'bad' },
    { companyId: 'bad' },
    { success: 'true' },
    { data: [{ group: 'unknown', groupEnabled: true, settings: [] }] },
  ])('rejects malformed menu %j', (changes) => {
    expect(
      GetSettingsResponseSchema.safeParse({
        success: true,
        data: [],
        totalGroups: 0,
        userId,
        ...changes,
      }).success,
    ).toBe(false);
  });
  it.each([{ updatedAt: 'yesterday' }, { message: 1 }])(
    'rejects malformed update response %j',
    (changes) => {
      expect(
        SettingUpdateResponseSchema.safeParse({
          message: 'Updated',
          ...changes,
        }).success,
      ).toBe(false);
    },
  );
});
