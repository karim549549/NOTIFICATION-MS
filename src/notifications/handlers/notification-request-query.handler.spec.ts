import { Audience } from '../../contracts';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import {
  createSqlTestSource,
  clearSqlTestSource,
  requestInput,
} from '../../testing/sql-test-source';
import { NotificationRequest } from '../entities/notification-request.entity';
import { NotificationRequestQueryHandler } from './notification-request-query.handler';

describe('NotificationRequestQueryHandler (Postgres)', () => {
  let source: DataSource;
  let handler: NotificationRequestQueryHandler;
  beforeAll(async () => {
    source = await createSqlTestSource();
    handler = new NotificationRequestQueryHandler(
      source.getRepository(NotificationRequest),
    );
  }, 30000);
  beforeEach(() => clearSqlTestSource(source));
  afterAll(async () => {
    await source?.destroy();
  });

  it('stores payload and timestamps, ignores redelivery without overwriting, and isolates audiences', async () => {
    const input = requestInput();
    const id = await source.transaction((manager) =>
      handler.insertIfAbsent(manager, { ...input }),
    );
    expect(id).toEqual(expect.any(String));
    expect(
      await handler.findByMessageAndAudience(input.messageId, input.audience),
    ).toMatchObject({ ...input, id });
    expect(
      await source.transaction((manager) =>
        handler.insertIfAbsent(manager, { ...input, priority: 99 }),
      ),
    ).toBeNull();
    expect(
      (await handler.findByMessageAndAudience(input.messageId, input.audience))
        ?.priority,
    ).toBe(5);
    const second = await source.transaction((manager) =>
      handler.insertIfAbsent(manager, { ...input, audience: Audience.Admin }),
    );
    expect(second).not.toBe(id);
    expect(await source.getRepository(NotificationRequest).count()).toBe(2);
    expect(
      await handler.findByMessageAndAudience(randomUUID(), Audience.Admin),
    ).toBeNull();
  });

  it('propagates SQL failures and rolls back the caller transaction', async () => {
    const input = requestInput();
    await expect(
      source.transaction(async (manager) => {
        await handler.insertIfAbsent(manager, { ...input });
        await handler.insertIfAbsent(
          manager,
          requestInput({ messageId: 'invalid' }),
        );
      }),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(
      await handler.findByMessageAndAudience(input.messageId, input.audience),
    ).toBeNull();
  });
});
