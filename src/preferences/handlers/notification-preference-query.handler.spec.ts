import { Category, PreferenceChannel } from '../../contracts';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import {
  clearSqlTestSource,
  createSqlTestSource,
} from '../../testing/sql-test-source';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { SavePreferenceInput } from '../interfaces/save-preference.interface';
import { NotificationPreferenceQueryHandler } from './notification-preference-query.handler';

describe('NotificationPreferenceQueryHandler (Postgres)', () => {
  let source: DataSource;
  let handler: NotificationPreferenceQueryHandler;
  const userId = randomUUID();
  const companyId = randomUUID();
  const input = (
    overrides: Partial<SavePreferenceInput> = {},
  ): SavePreferenceInput => ({
    userId,
    companyId: null,
    category: Category.Events,
    notificationKey: null,
    channel: null,
    enabled: false,
    ...overrides,
  });
  beforeAll(async () => {
    source = await createSqlTestSource();
    handler = new NotificationPreferenceQueryHandler(
      source.getRepository(NotificationPreference),
    );
  }, 30000);
  beforeEach(() => clearSqlTestSource(source));
  afterAll(async () => {
    await source?.destroy();
  });

  it.each([null, companyId])(
    'upserts null-aware category and channel overrides in company %s',
    async (company) => {
      for (const scope of [
        {},
        {
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.Email,
        },
      ]) {
        await handler.upsert(input({ companyId: company, ...scope }));
        const before = (
          await handler.findByScope({
            userId,
            companyId: company,
          })
        ).find(
          (row) => row.notificationKey === (scope.notificationKey ?? null),
        )!;
        await handler.upsert(
          input({ companyId: company, ...scope, enabled: true }),
        );
        const rows = await handler.findByScope({ userId, companyId: company });
        expect(
          rows.find(
            (row) => row.notificationKey === (scope.notificationKey ?? null),
          ),
        ).toMatchObject({
          id: before.id,
          createdAt: before.createdAt,
          ...input({ companyId: company, ...scope, enabled: true }),
        });
      }
      expect(await source.getRepository(NotificationPreference).count()).toBe(
        2,
      );
      expect(
        await handler.findByScope({ userId: randomUUID(), companyId: company }),
      ).toEqual([]);
      expect(
        await handler.findByScope({
          userId,
          companyId: company === null ? companyId : null,
        }),
      ).toEqual([]);
    },
  );

  it.each([null, companyId])(
    'returns only distinct disabled users matching category or channel in company %s',
    async (company) => {
      const categoryOff = randomUUID(),
        channelOff = randomUUID(),
        on = randomUUID(),
        wrongChannel = randomUUID(),
        wrongCompany = randomUUID(),
        wrongKey = randomUUID();
      await handler.upsert(input({ userId: categoryOff, companyId: company }));
      await handler.upsert(
        input({
          userId: categoryOff,
          companyId: company,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.Email,
        }),
      );
      await handler.upsert(
        input({
          userId: channelOff,
          companyId: company,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.Email,
        }),
      );
      await handler.upsert(
        input({ userId: on, companyId: company, enabled: true }),
      );
      await handler.upsert(
        input({
          userId: wrongChannel,
          companyId: company,
          notificationKey: 'event_cancelled',
          channel: PreferenceChannel.InApp,
        }),
      );
      await handler.upsert(
        input({
          userId: wrongCompany,
          companyId: company === null ? companyId : null,
        }),
      );
      await handler.upsert(
        input({
          userId: wrongKey,
          companyId: company,
          notificationKey: 'another',
          channel: PreferenceChannel.Email,
        }),
      );
      const query = {
        userIds: [
          categoryOff,
          channelOff,
          on,
          wrongChannel,
          wrongCompany,
          wrongKey,
          randomUUID(),
        ],
        companyId: company,
        category: Category.Events,
        notificationKey: 'event_cancelled',
        channel: PreferenceChannel.Email,
      };
      expect((await handler.findOptedOutUserIds(query)).sort()).toEqual(
        [categoryOff, channelOff].sort(),
      );
      expect(
        await handler.findOptedOutUserIds({ ...query, userIds: [] }),
      ).toEqual([]);
      expect(
        await handler.findOptedOutUserIds({ ...query, userIds: [on] }),
      ).toEqual([]);
    },
  );

  it('propagates scope constraint errors and leaves earlier overrides intact', async () => {
    await handler.upsert(input());
    await expect(
      handler.upsert(input({ notificationKey: 'event_cancelled' })),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(await handler.findByScope({ userId, companyId: null })).toHaveLength(
      1,
    );
  });
});
