import { Category, EntityKind } from '../../contracts';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError, SelectQueryBuilder } from 'typeorm';
import { ValidationException } from '../../common/exceptions/validation.exception';
import {
  clearSqlTestSource,
  createSqlTestSource,
  seedRequest,
} from '../../testing/sql-test-source';
import { NotificationGroup } from '../entities/notification-group.entity';
import { PlatformNotificationArchive } from '../entities/platform-notification-archive.entity';
import { PlatformNotification } from '../entities/platform-notification.entity';
import { NewNotificationGroup } from '../interfaces/new-notification-group.interface';
import { PlatformNotificationFilters } from '../interfaces/platform-notification-filters.interface';
import { PlatformNotificationQueryHandler } from './platform-notification-query.handler';

describe('PlatformNotificationQueryHandler (Postgres)', () => {
  let source: DataSource;
  let handler: PlatformNotificationQueryHandler;
  const userId = randomUUID(),
    otherUser = randomUUID(),
    companyId = randomUUID();
  let group: NewNotificationGroup;
  beforeAll(async () => {
    source = await createSqlTestSource();
    handler = new PlatformNotificationQueryHandler(
      source.getRepository(PlatformNotification),
      source.getRepository(NotificationGroup),
    );
  }, 30000);
  beforeEach(async () => {
    await clearSqlTestSource(source);
    group = {
      requestId: (await seedRequest(source)).id,
      key: 'event_cancelled',
      category: Category.Events,
      companyId,
      entities: { [EntityKind.Event]: randomUUID() },
      userIds: [userId],
    };
  });
  afterAll(async () => {
    await source?.destroy();
  });
  async function insert(overrides: Partial<NewNotificationGroup> = {}) {
    await source.transaction((manager) =>
      handler.insertGroup(manager, { ...group, ...overrides }),
    );
  }
  async function inbox() {
    await insert({ userIds: [userId, otherUser] });
    const [first] = await source
      .getRepository(PlatformNotification)
      .findBy({ userId });
    await source
      .getRepository(PlatformNotification)
      .update(first.id, { createdAt: new Date('2026-01-01') });
    await insert({ companyId: null });
    const second = (
      await source.getRepository(PlatformNotification).findBy({ userId })
    ).find((row) => row.id !== first.id)!;
    await source
      .getRepository(PlatformNotification)
      .update(second.id, { createdAt: new Date('2026-01-02') });
    await insert();
    const third = (
      await source.getRepository(PlatformNotification).findBy({ userId })
    ).find((row) => ![first.id, second.id].includes(row.id))!;
    await source.getRepository(PlatformNotification).update(third.id, {
      createdAt: new Date('2026-01-03'),
      readAt: new Date('2026-01-04'),
    });
    return [second.id, first.id, third.id];
  }

  it.each([0, 1, 1001])(
    'inserts %i unique recipients across chunk boundaries',
    async (count) => {
      const users = Array.from({ length: count }, () => randomUUID());
      await insert({ userIds: count ? [...users, users[0]] : [] });
      expect(await source.getRepository(NotificationGroup).count()).toBe(1);
      const rows = await source.getRepository(PlatformNotification).find();
      expect(rows.map((row) => row.userId).sort()).toEqual(users.sort());
      for (const row of rows)
        expect(row).toMatchObject({
          category: group.category,
          companyId,
          readAt: null,
        });
    },
  );

  it.each<[PlatformNotificationFilters, number[], number]>([
    [{}, [0, 1, 2], 3],
    [{ page: 1, limit: 1 }, [0], 3],
    [{ page: 2, limit: 2 }, [2], 3],
    [{ page: 2, limit: 1 }, [1], 3],
    [{ page: 3, limit: 1 }, [2], 3],
    [{ page: 4, limit: 1 }, [], 3],
    [{ isRead: false }, [0, 1], 2],
    [{ isRead: true }, [2], 1],
    [{ companyId }, [1, 2], 2],
    [{ companyId: randomUUID() }, [], 0],
    [{ category: Category.Events, companyId, isRead: false }, [1], 1],
  ])(
    'lists with filters %j using unread-first pagination',
    async (filters, positions, total) => {
      const ids = await inbox();
      const result = await handler.listForUser(userId, filters);
      expect(result).toMatchObject({
        total,
        page: filters.page ?? 1,
        limit: filters.limit ?? 20,
        totalPages: Math.ceil(total / (filters.limit ?? 20)),
        hasPrev: (filters.page ?? 1) > 1,
        hasNext: (filters.page ?? 1) < Math.ceil(total / (filters.limit ?? 20)),
      });
      expect(result.items.map((row) => row.id)).toEqual(
        positions.map((index) => ids[index]),
      );
      for (const row of result.items)
        expect(row).toMatchObject({
          category: group.category,
          key: group.key,
          entities: group.entities,
          isRead: row.id === ids[2],
        });
      expect(await handler.listForUser(randomUUID(), filters)).toMatchObject({
        items: [],
        total: 0,
      });
    },
  );

  it('counts unread rows for the given user only and rejects excessive limits', async () => {
    await inbox();
    expect(await handler.countUnreadByCategory(userId)).toEqual([
      { category: Category.Events, count: 2 },
    ]);
    expect(await handler.countUnreadByCategory(randomUUID())).toEqual([]);
    await expect(
      handler.listForUser(userId, { limit: 1001 }),
    ).rejects.toBeInstanceOf(ValidationException);
  });

  it('marks only owned unread ids and preserves timestamps on repeated reads', async () => {
    const ids = await inbox();
    const other = (
      await source
        .getRepository(PlatformNotification)
        .findOneByOrFail({ userId: otherUser })
    ).id;
    const oldRead = (
      await source
        .getRepository(PlatformNotification)
        .findOneByOrFail({ id: ids[2] })
    ).readAt;
    expect(await handler.markRead(userId, [])).toBe(0);
    expect(
      await handler.markRead(userId, [
        ids[0],
        ids[0],
        ids[2],
        other,
        randomUUID(),
      ]),
    ).toBe(1);
    expect(
      (
        await source
          .getRepository(PlatformNotification)
          .findOneByOrFail({ id: ids[0] })
      ).readAt,
    ).toBeInstanceOf(Date);
    expect(
      (
        await source
          .getRepository(PlatformNotification)
          .findOneByOrFail({ id: ids[2] })
      ).readAt,
    ).toEqual(oldRead);
    expect(await handler.markRead(userId, [ids[0]])).toBe(0);
    expect(await handler.markAllRead(userId)).toBe(1);
    expect(await handler.markAllRead(userId)).toBe(0);
    expect(
      (
        await source
          .getRepository(PlatformNotification)
          .findOneByOrFail({ id: other })
      ).readAt,
    ).toBeNull();
  });

  it('archives only owned ids, preserves read state and commits the move atomically', async () => {
    const ids = await inbox();
    const other = await source
      .getRepository(PlatformNotification)
      .findOneByOrFail({ userId: otherUser });
    expect(
      await source.transaction((manager) =>
        handler.archive(manager, userId, []),
      ),
    ).toBe(0);
    expect(
      await source.transaction((manager) =>
        handler.archive(manager, userId, [other.id, randomUUID()]),
      ),
    ).toBe(0);
    const before = await source
      .getRepository(PlatformNotification)
      .findOneByOrFail({ id: ids[2] });
    expect(
      await source.transaction((manager) =>
        handler.archive(manager, userId, [ids[0], ids[2], other.id]),
      ),
    ).toBe(2);
    const archived = await source
      .getRepository(PlatformNotificationArchive)
      .findOneByOrFail({ id: ids[2] });
    expect(archived).toMatchObject({
      id: before.id,
      groupId: before.groupId,
      userId,
      category: before.category,
      companyId,
      readAt: before.readAt,
    });
    expect(await source.getRepository(PlatformNotification).count()).toBe(2);
    expect(
      await source.getRepository(PlatformNotificationArchive).count(),
    ).toBe(2);
  });

  it('returns zero for empty or unowned archive selections', async () => {
    const ids = await inbox();
    for (const selection of [[], [randomUUID()], ids]) {
      expect(
        await source.transaction((manager) =>
          handler.archive(manager, randomUUID(), selection),
        ),
      ).toBe(0);
    }
    expect(await source.getRepository(PlatformNotification).count()).toBe(4);
    expect(
      await source.getRepository(PlatformNotificationArchive).count(),
    ).toBe(0);
  });

  it('omits a view when its group disappears between the inbox and group reads', async () => {
    await inbox();
    const find = jest
      .spyOn(source.getRepository(NotificationGroup), 'find')
      .mockResolvedValue([]);
    try {
      expect(await handler.listForUser(userId, {})).toMatchObject({
        total: 3,
        items: [],
      });
      expect(find).toHaveBeenCalledWith({
        select: { id: true, key: true, entities: true },
        where: { id: expect.objectContaining({ _type: 'in' }) },
      });
    } finally {
      find.mockRestore();
    }
  });

  it('treats absent update counts as zero changed rows', async () => {
    const update = jest
      .spyOn(source.getRepository(PlatformNotification), 'update')
      .mockResolvedValue({ raw: [], generatedMaps: [] });
    try {
      expect(await handler.markRead(userId, [randomUUID()])).toBe(0);
      expect(await handler.markAllRead(userId)).toBe(0);
    } finally {
      update.mockRestore();
    }
  });

  it('returns an empty page when a count query supplies no aggregate row', async () => {
    const count = jest
      .spyOn(SelectQueryBuilder.prototype, 'getRawOne')
      .mockResolvedValue(undefined);
    try {
      expect(await handler.listForUser(userId, {})).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
        hasNext: false,
        hasPrev: false,
      });
    } finally {
      count.mockRestore();
    }
  });

  it('treats an absent retention count as zero and scopes the timeout to the transaction', async () => {
    const query = jest.spyOn(source.manager, 'query').mockResolvedValue([]);
    try {
      expect(await handler.archiveOlderThan(source.manager, 30)).toBe(0);
      expect(query).toHaveBeenNthCalledWith(
        1,
        'SET LOCAL statement_timeout = 0',
      );
      expect(query).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('FOR UPDATE SKIP LOCKED'),
        [30],
      );
    } finally {
      query.mockRestore();
    }
  });

  it('rolls back a group when one of its recipient inserts fails', async () => {
    await expect(
      insert({ userIds: [userId, 'invalid-uuid'] }),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(await source.getRepository(NotificationGroup).count()).toBe(0);
    expect(await source.getRepository(PlatformNotification).count()).toBe(0);
  });

  it('rolls back the retention delete if the archive insert fails', async () => {
    await inbox();
    const row = await source
      .getRepository(PlatformNotification)
      .findOneByOrFail({ userId });
    await source.getRepository(PlatformNotificationArchive).insert({ ...row });
    await expect(
      source.transaction((manager) => handler.archiveOlderThan(manager, 30)),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(await source.getRepository(PlatformNotification).count()).toBe(4);
    expect(
      await source.getRepository(PlatformNotificationArchive).count(),
    ).toBe(1);
  });

  it('rolls back a failed archive insert rather than losing the inbox row', async () => {
    const ids = await inbox();
    const row = await source
      .getRepository(PlatformNotification)
      .findOneByOrFail({ id: ids[0] });
    await source.getRepository(PlatformNotificationArchive).insert({ ...row });
    await expect(
      source.transaction((manager) =>
        handler.archive(manager, userId, [ids[0]]),
      ),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(
      await source
        .getRepository(PlatformNotification)
        .findOneBy({ id: ids[0] }),
    ).toMatchObject({ id: ids[0] });
  });

  it('retains fresh rows and moves expired read and unread rows once with SKIP LOCKED', async () => {
    await inbox();
    await source
      .getRepository(PlatformNotification)
      .update({ userId: otherUser }, { createdAt: new Date('2026-01-01') });
    await insert();
    const fresh = (
      await source.getRepository(PlatformNotification).find()
    ).find(
      (row) =>
        row.createdAt.getUTCFullYear() !== 2026 ||
        row.createdAt.getUTCMonth() !== 0,
    )!;
    expect(
      await source.transaction((manager) =>
        handler.archiveOlderThan(manager, 30),
      ),
    ).toBe(4);
    expect(
      await source.getRepository(PlatformNotification).find(),
    ).toMatchObject([{ id: fresh.id }]);
    expect(
      await source.getRepository(PlatformNotificationArchive).count(),
    ).toBe(4);
    expect(
      await source.transaction((manager) =>
        handler.archiveOlderThan(manager, 30),
      ),
    ).toBe(0);
  });
});
