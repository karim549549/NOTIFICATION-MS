import { randomUUID } from 'node:crypto';
import { Audience } from '../../contracts';
import { databaseErrorOf } from '../../database/database-error';
import {
  clearTestDatabase,
  createTestDatabase,
  requestInput,
  TestDatabase,
} from '../../testing/sql-test-source';
import { notificationRequests } from '../entities/notification-request.table';
import { NotificationRequestQueryHandler } from './notification-request-query.handler';

describe('NotificationRequestQueryHandler (Postgres)', () => {
  let database: TestDatabase;
  let handler: NotificationRequestQueryHandler;
  beforeAll(async () => {
    database = await createTestDatabase();
    handler = new NotificationRequestQueryHandler(database.db);
  }, 30000);
  beforeEach(() => clearTestDatabase(database));
  afterAll(() => database.close());

  const insert = (input = requestInput()) =>
    database.db.transaction((tx) => handler.insertIfAbsent(tx, input));

  it('ignores a redelivery without overwriting, and isolates audiences', async () => {
    const input = requestInput();
    const id = await insert(input);
    expect(id).toEqual(expect.any(String));
    expect(await insert({ ...input, priority: 99 })).toBeNull();
    expect(
      await handler.findByMessageAndAudience(input.messageId, input.audience),
    ).toMatchObject({ ...input, id, priority: 5 });
    expect(await insert({ ...input, audience: Audience.Admin })).not.toBe(id);
    expect(await database.db.$count(notificationRequests)).toBe(2);
    expect(
      await handler.findByMessageAndAudience(randomUUID(), Audience.Admin),
    ).toBeNull();
  });

  it.each([
    [requestInput({ messageId: 'invalid' }), '22P02', undefined],
    [
      requestInput({ audience: 'nobody' as Audience }),
      '23514',
      'ck_notification_request_audience',
    ],
  ])(
    'exposes the database error code of a rejected insert %#',
    async (input, code, constraint) => {
      const error: unknown = await insert(input).catch((e: unknown) => e);
      expect(databaseErrorOf(error)).toMatchObject({ code });
      expect(databaseErrorOf(error)?.constraint).toBe(constraint);
    },
  );
});
