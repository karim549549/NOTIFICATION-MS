import { EmailLocale } from '../../contracts';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import {
  clearSqlTestSource,
  createSqlTestSource,
  seedRequest,
} from '../../testing/sql-test-source';
import { OutboundBatch } from '../entities/outbound-batch.entity';
import { DeliveryChannel } from '../enums/delivery-channel.enum';
import { DeliveryStatus } from '../enums/delivery-status.enum';
import { NewOutboundBatch } from '../interfaces/new-outbound-batch.interface';
import { OutboundBatchQueryHandler } from './outbound-batch-query.handler';

describe('OutboundBatchQueryHandler (Postgres)', () => {
  let source: DataSource;
  let handler: OutboundBatchQueryHandler;
  let input: NewOutboundBatch;
  beforeAll(async () => {
    source = await createSqlTestSource();
    handler = new OutboundBatchQueryHandler(
      source.getRepository(OutboundBatch),
    );
  }, 30000);
  beforeEach(async () => {
    await clearSqlTestSource(source);
    input = {
      requestId: (await seedRequest(source)).id,
      channel: DeliveryChannel.Email,
      locale: EmailLocale.En,
      priority: 5,
      recipients: [
        {
          address: 'recipient@example.test',
          name: 'Recipient',
          personalization: { value: 1 },
        },
      ],
    };
  });
  afterAll(async () => {
    await source?.destroy();
  });
  async function batch(overrides: Partial<OutboundBatch> = {}) {
    return source.getRepository(OutboundBatch).save({ ...input, ...overrides });
  }

  it('inserts batches with defaults, explicit schedule and sandbox status; empty input is a no-op', async () => {
    await source.transaction((manager) => handler.insertBatches(manager, []));
    expect(await source.getRepository(OutboundBatch).count()).toBe(0);
    const future = new Date('2099-01-01');
    await source.transaction((manager) =>
      handler.insertBatches(manager, [
        input,
        {
          ...input,
          locale: EmailLocale.Ar,
          nextAttemptAt: future,
          status: DeliveryStatus.Sandboxed,
        },
      ]),
    );
    const rows = await source
      .getRepository(OutboundBatch)
      .find({ order: { locale: 'DESC' } });
    expect(rows[0]).toMatchObject({
      ...input,
      status: DeliveryStatus.Pending,
      attempts: 0,
      lockedUntil: null,
    });
    expect(rows[1]).toMatchObject({
      ...input,
      locale: EmailLocale.Ar,
      nextAttemptAt: future,
      status: DeliveryStatus.Sandboxed,
    });
    expect(await handler.dequeue([DeliveryChannel.Email], 10, 60)).toHaveLength(
      1,
    );
  });

  it('claims due batches by priority then schedule, increments attempts, leases and hydrates requests', async () => {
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
    const [first] = await handler.dequeue([DeliveryChannel.Email], 1, 60);
    expect(first).toMatchObject({
      id: earlier.id,
      status: DeliveryStatus.Sending,
      attempts: 1,
      request: { id: input.requestId, key: 'event_cancelled' },
    });
    expect(first.lockedUntil!.getTime()).toBeGreaterThanOrEqual(before + 59000);
    expect(first.lockedUntil!.getTime()).toBeLessThanOrEqual(
      Date.now() + 61000,
    );
    expect(
      (await handler.dequeue([DeliveryChannel.Email], 1, 60)).map(
        (row) => row.id,
      ),
    ).toEqual([later.id]);
    expect(
      (await handler.dequeue([DeliveryChannel.Email], 1, 60)).map(
        (row) => row.id,
      ),
    ).toEqual([low.id]);
    expect(await handler.dequeue([DeliveryChannel.Email], 10, 60)).toEqual([]);
  });

  it('reclaims expired sending leases and excludes future, active, terminal, sandboxed and other-channel rows', async () => {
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
    await batch({ status: DeliveryStatus.Sending, lockedUntil: null });
    for (const status of [
      DeliveryStatus.Sent,
      DeliveryStatus.Dead,
      DeliveryStatus.Split,
      DeliveryStatus.Sandboxed,
    ])
      await batch({ status });
    const sms = await batch({ channel: DeliveryChannel.Sms });
    expect(await handler.dequeue([], 10, 60)).toEqual([]);
    expect(await handler.dequeue([DeliveryChannel.Email], 0, 60)).toEqual([]);
    expect(
      await handler.dequeue([DeliveryChannel.Email], 10, 60),
    ).toMatchObject([
      { id: expired.id, attempts: 3, status: DeliveryStatus.Sending },
    ]);
    expect(
      await handler.dequeue(
        [DeliveryChannel.Sms, DeliveryChannel.Whatsapp],
        10,
        60,
      ),
    ).toMatchObject([{ id: sms.id }]);
  });

  it.each([
    DeliveryStatus.Pending,
    DeliveryStatus.Sending,
    DeliveryStatus.Sent,
    DeliveryStatus.Dead,
    DeliveryStatus.Split,
    DeliveryStatus.Sandboxed,
  ])('guards all state transitions from %s', async (status) => {
    const row = await batch({
      status,
      lockedUntil: new Date('2099-01-01'),
      lastError: 'old error',
    });
    const sentAt = new Date('2026-01-01');
    expect(await handler.markSent(row.id, 'provider-id', sentAt)).toBe(
      status === DeliveryStatus.Sending,
    );
    const after = await source
      .getRepository(OutboundBatch)
      .findOneByOrFail({ id: row.id });
    expect(after).toMatchObject(
      status === DeliveryStatus.Sending
        ? {
            status: DeliveryStatus.Sent,
            providerMessageId: 'provider-id',
            sentAt,
            lockedUntil: null,
            lastError: null,
          }
        : {
            status,
            lockedUntil: row.lockedUntil,
            lastError: 'old error',
            sentAt: null,
          },
    );
    await source.getRepository(OutboundBatch).update(row.id, { status });
    expect(
      await source.transaction((manager) =>
        handler.markSplit(manager, row.id, 'too large'),
      ),
    ).toBe(status === DeliveryStatus.Sending);
    expect(
      await source.getRepository(OutboundBatch).findOneByOrFail({ id: row.id }),
    ).toMatchObject(
      status === DeliveryStatus.Sending
        ? {
            status: DeliveryStatus.Split,
            lastError: 'too large',
            lockedUntil: null,
          }
        : { status },
    );
    await source.getRepository(OutboundBatch).update(row.id, { status });
    const change = {
      status: DeliveryStatus.Dead as const,
      nextAttemptAt: new Date('2027-01-01'),
      lastError: 'permanent',
    };
    expect(await handler.recordFailure(row.id, change)).toBe(
      status === DeliveryStatus.Sending,
    );
    expect(
      await source.getRepository(OutboundBatch).findOneByOrFail({ id: row.id }),
    ).toMatchObject(
      status === DeliveryStatus.Sending
        ? { ...change, lockedUntil: null }
        : { status },
    );
  });

  it('records a retry and does not claim it until due; unknown ids change nothing', async () => {
    const row = await batch({ status: DeliveryStatus.Sending, attempts: 1 });
    const change = {
      status: DeliveryStatus.Pending as const,
      nextAttemptAt: new Date('2099-01-01'),
      lastError: 'retry',
    };
    expect(await handler.recordFailure(row.id, change)).toBe(true);
    expect(await handler.dequeue([DeliveryChannel.Email], 10, 60)).toEqual([]);
    expect(await handler.markSent(randomUUID(), 'id', new Date())).toBe(false);
    expect(await handler.recordFailure(randomUUID(), change)).toBe(false);
    expect(
      await source.transaction((manager) =>
        handler.markSplit(manager, randomUUID(), 'reason'),
      ),
    ).toBe(false);
  });

  it('propagates invalid foreign keys and rolls back earlier inserts', async () => {
    await expect(
      source.transaction(async (manager) => {
        await handler.insertBatches(manager, [input]);
        await handler.insertBatches(manager, [
          { ...input, requestId: randomUUID() },
        ]);
      }),
    ).rejects.toBeInstanceOf(QueryFailedError);
    expect(await source.getRepository(OutboundBatch).count()).toBe(0);
  });

  it('treats an update result without an affected count as no transition', async () => {
    const repository = source.getRepository(OutboundBatch);
    const update = jest.spyOn(repository, 'update').mockResolvedValue({
      raw: [],
      generatedMaps: [],
      affected: undefined,
    });
    const isolated = new OutboundBatchQueryHandler(repository);
    const id = randomUUID();
    const sentAt = new Date('2026-01-01');
    expect(await isolated.markSent(id, 'provider', sentAt)).toBe(false);
    expect(update).toHaveBeenLastCalledWith(
      { id, status: DeliveryStatus.Sending },
      {
        status: DeliveryStatus.Sent,
        providerMessageId: 'provider',
        sentAt,
        lockedUntil: null,
        lastError: null,
      },
    );
    const change = {
      status: DeliveryStatus.Pending as const,
      nextAttemptAt: sentAt,
      lastError: 'retry',
    };
    expect(await isolated.recordFailure(id, change)).toBe(false);
    expect(update).toHaveBeenLastCalledWith(
      { id, status: DeliveryStatus.Sending },
      { ...change, lockedUntil: null },
    );
    update.mockRestore();

    const managerUpdate = jest
      .spyOn(source.manager, 'update')
      .mockResolvedValue({ raw: [], generatedMaps: [] });
    expect(await isolated.markSplit(source.manager, id, 'too large')).toBe(
      false,
    );
    expect(managerUpdate).toHaveBeenCalledWith(
      OutboundBatch,
      { id, status: DeliveryStatus.Sending },
      {
        status: DeliveryStatus.Split,
        lastError: 'too large',
        lockedUntil: null,
      },
    );
    managerUpdate.mockRestore();
  });

  it.each(['markSent', 'recordFailure', 'markSplit', 'dequeue'] as const)(
    'preserves a database failure from %s',
    async (method) => {
      const repository = source.getRepository(OutboundBatch);
      const isolated = new OutboundBatchQueryHandler(repository);
      const error = new Error('database unavailable');
      const repositoryUpdate = jest
        .spyOn(repository, 'update')
        .mockRejectedValue(error);
      const managerUpdate = jest
        .spyOn(source.manager, 'update')
        .mockRejectedValue(error);
      const query = jest.spyOn(repository, 'query').mockRejectedValue(error);
      const id = randomUUID();
      const action = {
        markSent: () => isolated.markSent(id, 'provider', new Date()),
        recordFailure: () =>
          isolated.recordFailure(id, {
            status: DeliveryStatus.Dead,
            nextAttemptAt: new Date(),
            lastError: 'dead',
          }),
        markSplit: () => isolated.markSplit(source.manager, id, 'split'),
        dequeue: () => isolated.dequeue([DeliveryChannel.Email], 1, 60),
      }[method];
      try {
        await expect(action()).rejects.toBe(error);
      } finally {
        repositoryUpdate.mockRestore();
        managerUpdate.mockRestore();
        query.mockRestore();
      }
    },
  );
});
