import { Category, EntityKind } from '../contracts';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import { PlatformService } from './platform.service';
import { PlatformNotificationQueryHandler } from './handlers/platform-notification-query.handler';
describe('Platform inbox API', () => {
  const counts = (events: number) => ({
    ...Object.fromEntries(Object.values(Category).map((name) => [name, 0])),
    events,
  });
  const manager = {} as EntityManager;
  const query: jest.Mocked<
    Pick<
      PlatformNotificationQueryHandler,
      | 'insertGroup'
      | 'listForUser'
      | 'countUnreadByCategory'
      | 'archiveOlderThan'
      | 'markRead'
      | 'markAllRead'
      | 'archive'
    >
  > = {
    insertGroup: jest.fn(),
    listForUser: jest.fn(),
    countUnreadByCategory: jest.fn(),
    archiveOlderThan: jest.fn(),
    markRead: jest.fn(),
    markAllRead: jest.fn(),
    archive: jest.fn(),
  };
  const transaction: jest.Mocked<Pick<TransactionManager, 'run'>> = {
    run: jest.fn(),
  };
  const service = new PlatformService(
    query as unknown as PlatformNotificationQueryHandler,
    transaction as unknown as TransactionManager,
  );
  const userId = '11111111-1111-4111-8111-111111111111';
  beforeEach(() => {
    jest.resetAllMocks();
    transaction.run.mockImplementation(
      (work: (m: EntityManager) => Promise<unknown>) => work(manager),
    );
  });

  it('stores the complete group with the caller transaction', async () => {
    const group = {
      requestId: 'request',
      key: 'event_cancelled' as const,
      category: Category.Events,
      companyId: null,
      entities: { [EntityKind.Event]: 'event' },
      userIds: ['user'],
    };
    await service.createGroup(manager, group);
    expect(query.insertGroup).toHaveBeenCalledWith(manager, group);
  });
  it.each([
    [[]],
    [
      [
        {
          id: userId,
          category: Category.Events,
          key: 'event_cancelled' as const,
          isRead: false,
          entities: { [EntityKind.Event]: userId },
          createdAt: new Date('2026-01-01Z'),
        },
      ],
    ],
  ])('maps inbox rows and preserves pagination (%j)', async (rows) => {
    const page = {
      items: rows,
      total: rows.length,
      page: 1,
      limit: 21,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    };
    query.listForUser.mockResolvedValue(page);
    const filters = {
      page: 1,
      limit: 21,
      category: Category.Events,
      isRead: false,
      companyId: userId,
    };
    const result = await service.list(userId, filters);
    expect(query.listForUser).toHaveBeenCalledWith(userId, filters);
    expect(result).toEqual({
      ...page,
      items: rows.map((row) => ({
        id: row.id,
        group: row.category,
        type: row.key,
        isRead: row.isRead,
        entities: row.entities,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });
  it.each([undefined, Category.Events])(
    'counts all categories and requested group %s',
    async (group) => {
      query.countUnreadByCategory.mockResolvedValue([
        { category: Category.Events, count: 4 },
      ]);
      expect(await service.unreadCount(userId, group)).toEqual({
        totalCount: 4,
        groupCounts: counts(4),
        ...(group ? { count: 4 } : {}),
      });
      expect(query.countUnreadByCategory).toHaveBeenCalledWith(userId);
    },
  );
  it('fills absent categories with zero', async () => {
    query.countUnreadByCategory.mockResolvedValue([]);
    expect(await service.unreadCount(userId, Category.Events)).toEqual({
      totalCount: 0,
      count: 0,
      groupCounts: counts(0),
    });
  });
  it.each([0, 3])(
    'returns affected counts %s for both read operations',
    async (count) => {
      query.markRead.mockResolvedValue(count);
      query.markAllRead.mockResolvedValue(count);
      expect(await service.markRead(userId, [userId])).toEqual({
        message: 'Notifications marked as read successfully',
        count,
      });
      expect(query.markRead).toHaveBeenCalledWith(userId, [userId]);
      expect(await service.markAllRead(userId)).toEqual({
        message: 'All notifications marked as read successfully',
        count,
      });
      expect(query.markAllRead).toHaveBeenCalledWith(userId);
    },
  );
  it('archives deletions and expired rows in the supplied transaction', async () => {
    query.archiveOlderThan.mockResolvedValue(7);
    expect(await service.archiveExpired(30)).toBe(7);
    expect(query.archiveOlderThan).toHaveBeenCalledWith(manager, 30);
    expect(await service.remove(userId, [userId])).toEqual({
      message: 'Notifications deleted successfully',
    });
    expect(query.archive).toHaveBeenCalledWith(manager, userId, [userId]);
  });
  it.each([
    'list',
    'unreadCount',
    'markRead',
    'markAllRead',
    'remove',
    'archiveExpired',
    'createGroup',
  ] as const)('propagates %s failures', async (method) => {
    const error = new Error('database unavailable');
    for (const mock of Object.values(query)) mock.mockRejectedValue(error);
    const group = {
      requestId: 'r',
      key: 'event_cancelled' as const,
      category: Category.Events,
      companyId: null,
      entities: {},
      userIds: [],
    };
    const calls = {
      list: () => service.list(userId, {}),
      unreadCount: () => service.unreadCount(userId),
      markRead: () => service.markRead(userId, []),
      markAllRead: () => service.markAllRead(userId),
      remove: () => service.remove(userId, []),
      archiveExpired: () => service.archiveExpired(1),
      createGroup: () => service.createGroup(manager, group),
    };
    await expect(calls[method]()).rejects.toBe(error);
  });
});
