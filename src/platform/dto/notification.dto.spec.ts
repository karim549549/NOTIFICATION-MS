import { Category } from '../../contracts';
import {
  DeleteNotificationsResponseSchema,
  GetNotificationsResponseSchema,
  MarkReadResponseSchema,
  NotificationResponseSchema,
  UnreadCountResponseSchema,
  InboxCallerQuerySchema,
  ListNotificationsQuerySchema,
  NotificationIdsSchema,
  UnreadCountQuerySchema,
} from './notification.dto';

describe('notification DTO validation', () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  it('coerces defaults and both boolean query values', () => {
    expect(ListNotificationsQuerySchema.parse({ userId })).toEqual({
      userId,
      page: 1,
      limit: 21,
    });
    for (const isRead of ['true', 'false'])
      expect(
        ListNotificationsQuerySchema.parse({
          userId,
          page: '2',
          limit: '50',
          isRead,
        }),
      ).toEqual({ userId, page: 2, limit: 50, isRead: isRead === 'true' });
    expect(InboxCallerQuerySchema.parse({ userId, companyId: userId })).toEqual(
      { userId, companyId: userId },
    );
    expect(
      UnreadCountQuerySchema.parse({ userId, group: Category.Events }),
    ).toEqual({ userId, group: Category.Events });
    expect(NotificationIdsSchema.parse({ ids: [] })).toEqual({ ids: [] });
    expect(
      NotificationIdsSchema.parse({ ids: Array<string>(100).fill(userId) }).ids,
    ).toHaveLength(100);
  });
  it.each([
    { userId: 'bad' },
    { userId, companyId: 'bad' },
    { userId, page: 0 },
    { userId, page: 1.5 },
    { userId, limit: 51 },
    { userId, limit: 0 },
    { userId, isRead: true },
    { userId, group: 'unknown' },
  ])('rejects invalid inbox query %j', (input) => {
    expect(ListNotificationsQuerySchema.safeParse(input).success).toBe(false);
  });
  it.each([
    ['bad'],
    Array<string>(101).fill(userId),
    ['11111111-1111-1111-8111-111111111111'],
  ])('rejects invalid notification ids %j', (ids) => {
    expect(NotificationIdsSchema.safeParse({ ids }).success).toBe(false);
  });

  const notification = {
    id: userId,
    group: Category.Events,
    type: 'event_cancelled',
    isRead: false,
    entities: { event: userId },
    createdAt: '2026-12-13T10:00:00.000Z',
  };
  it('accepts complete response shapes', () => {
    expect(NotificationResponseSchema.parse(notification)).toEqual(
      notification,
    );
    const page = {
      items: [notification],
      total: 1,
      page: 1,
      limit: 21,
      totalPages: 1,
      hasNext: false,
      hasPrev: false,
    };
    expect(GetNotificationsResponseSchema.parse(page)).toEqual(page);
    expect(
      UnreadCountResponseSchema.parse({
        totalCount: 0,
        groupCounts: {},
        count: 0,
      }),
    ).toEqual({ totalCount: 0, groupCounts: {}, count: 0 });
    expect(MarkReadResponseSchema.parse({ message: 'Read', count: 0 })).toEqual(
      { message: 'Read', count: 0 },
    );
    expect(
      DeleteNotificationsResponseSchema.parse({ message: 'Deleted' }),
    ).toEqual({ message: 'Deleted' });
  });
  it.each([
    { id: 'bad' },
    { group: 'other' },
    { isRead: 'false' },
    { entities: { event: 'bad' } },
    { entities: { unknown: userId } },
    { createdAt: 'yesterday' },
  ])('rejects invalid notification response %j', (changes) => {
    expect(
      NotificationResponseSchema.safeParse({ ...notification, ...changes })
        .success,
    ).toBe(false);
  });
  it.each([
    { count: -1 },
    { count: 0.5 },
    { totalCount: -1 },
    { groupCounts: { events: -1 } },
    { groupCounts: { other: 0 } },
  ])('rejects invalid counts %j', (changes) => {
    expect(
      UnreadCountResponseSchema.safeParse({
        totalCount: 0,
        groupCounts: {},
        ...changes,
      }).success,
    ).toBe(false);
  });
  it.each([-1, 1.5, '1'])('rejects invalid affected count %j', (count) => {
    expect(
      MarkReadResponseSchema.safeParse({ message: 'Read', count }).success,
    ).toBe(false);
  });
});
