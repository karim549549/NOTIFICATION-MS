import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { Channel, Locale } from '../../contracts';
import { databaseErrorOf } from '../../database/database-error';
import {
  clearTestDatabase,
  createTestDatabase,
  seedRequest,
  TestDatabase,
} from '../../testing/sql-test-source';
import { outboundBatches } from '../entities/outbound-batch.table';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { NewOutboundBatch } from '../interfaces/new-outbound-batch.interface';
import { OutboundBatchQueryHandler } from './outbound-batch-query.handler';

describe('OutboundBatchQueryHandler (Postgres)', () => {
  let database: TestDatabase;
  let handler: OutboundBatchQueryHandler;
  let input: NewOutboundBatch;
  beforeAll(async () => {
    database = await createTestDatabase();
    handler = new OutboundBatchQueryHandler(database.db);
  }, 30000);
  beforeEach(async () => {
    await clearTestDatabase(database);
    input = {
      requestId: (await seedRequest(database)).id,
      channel: Channel.Email,
      locale: Locale.En,
      priority: 5,
      recipients: [{ address: 'recipient@example.test' }],
    };
  });
  afterAll(() => database.close());

  const batch = async (
    overrides: Partial<typeof outboundBatches.$inferInsert> = {},
  ) => {
    const [row] = await database.db
      .insert(outboundBatches)
      .values({ ...input, ...overrides })
      .returning();
    return row;
  };
  const find = async (id: string) => {
    const [row] = await database.db
      .select()
      .from(outboundBatches)
      .where(eq(outboundBatches.id, id));
    return row;
  };

  it('inserts batches with defaults; empty input is a no-op', async () => {
    await database.db.transaction((tx) => handler.insertBatches(tx, []));
    expect(await database.db.$count(outboundBatches)).toBe(0);
    await database.db.transaction((tx) => handler.insertBatches(tx, [input]));
    const [row] = await database.db.select().from(outboundBatches);
    expect(row).toMatchObject({
      ...input,
      status: DeliveryStatus.Pending,
      attempts: 0,
      lockedUntil: null,
    });
  });

  it('claims due batches by priority then schedule, with their request', async () => {
    const low = await batch({
      priority: 1,
      nextAttemptAt: new Date('2020-01-01'),
    });
    const later = await batch({
      priority: 10,
      nextAttemptAt: new Date('2021-01-01'),
    });
    const earlier = await batch({
      priority: 10,
      nextAttemptAt: new Date('2020-01-01'),
    });
    const before = Date.now();
    const [first] = await handler.dequeue([Channel.Email], 1, 60);
    expect(first).toMatchObject({
      id: earlier.id,
      status: DeliveryStatus.Sending,
      attempts: 1,
      request: { id: input.requestId, key: 'order_confirmed' },
    });
    expect(first.lockedUntil!.getTime()).toBeGreaterThanOrEqual(before + 59000);
    for (const expected of [later, low]) {
      const claimed = await handler.dequeue([Channel.Email], 1, 60);
      expect(claimed.map((row) => row.id)).toEqual([expected.id]);
    }
    expect(await handler.dequeue([Channel.Email], 10, 60)).toEqual([]);
  });

  it('reclaims expired leases and skips everything that is not due', async () => {
    const expired = await batch({
      status: DeliveryStatus.Sending,
      lockedUntil: new Date('2020-01-01'),
      attempts: 2,
    });
    await batch({ nextAttemptAt: new Date('2099-01-01') });
    await batch({
      status: DeliveryStatus.Sending,
      lockedUntil: new Date('2099-01-01'),
    });
    for (const status of [
      DeliveryStatus.Sent,
      DeliveryStatus.Dead,
      DeliveryStatus.Sandboxed,
    ])
      await batch({ status });
    const sms = await batch({ channel: Channel.Sms });
    expect(await handler.dequeue([Channel.Email], 10, 60)).toMatchObject([
      { id: expired.id, attempts: 3 },
    ]);
    expect(await handler.dequeue([Channel.Sms], 10, 60)).toMatchObject([
      { id: sms.id },
    ]);
  });

  it.each(Object.values(DeliveryStatus))(
    'only changes a batch that is being sent, starting from %s',
    async (status) => {
      const changes = status === DeliveryStatus.Sending;
      const sent = await batch({ status });
      const failed = await batch({ status });
      const failure = {
        status: DeliveryStatus.Dead as const,
        nextAttemptAt: new Date('2027-01-01'),
        lastError: 'permanent',
      };

      expect(await handler.markSent(sent.id, 'provider', new Date())).toBe(
        changes,
      );
      expect(await handler.recordFailure(failed.id, failure)).toBe(changes);

      expect((await find(sent.id)).status).toBe(
        changes ? DeliveryStatus.Sent : status,
      );
      expect((await find(failed.id)).status).toBe(
        changes ? DeliveryStatus.Dead : status,
      );
    },
  );

  it('rolls back earlier inserts when a later one is invalid', async () => {
    const error: unknown = await database.db
      .transaction(async (tx) => {
        await handler.insertBatches(tx, [input]);
        await handler.insertBatches(tx, [
          { ...input, requestId: randomUUID() },
        ]);
      })
      .catch((e: unknown) => e);
    expect(databaseErrorOf(error)?.code).toBe('23503');
    expect(await database.db.$count(outboundBatches)).toBe(0);
  });
});
