import { DataSource } from 'typeorm';
import { NotificationRequest } from '../../notifications/entities/notification-request.entity';
import {
  clearSqlTestSource,
  createSqlTestSource,
  requestInput,
} from '../../testing/sql-test-source';
import { TransactionManager } from './transaction-manager.service';

describe('TransactionManager (Postgres)', () => {
  let source: DataSource;
  let transactions: TransactionManager;
  beforeAll(async () => {
    source = await createSqlTestSource();
    transactions = new TransactionManager(source);
  }, 30000);
  beforeEach(() => clearSqlTestSource(source));
  afterAll(async () => {
    await source?.destroy();
  });

  it('passes the transaction manager, commits writes and returns the work result', async () => {
    const result = await transactions.run(async (manager) => {
      expect(manager.queryRunner?.isTransactionActive).toBe(true);
      const request = await manager.save(NotificationRequest, requestInput());
      return {
        id: request.id,
        count: await manager.count(NotificationRequest),
      };
    });
    expect(result.count).toBe(1);
    expect(
      await source
        .getRepository(NotificationRequest)
        .findOneBy({ id: result.id }),
    ).toMatchObject({ id: result.id });
  });

  it.each(['throw', 'reject'])(
    'rolls back and preserves the original error when work fails by %s',
    async (mode) => {
      const error = new Error('work failed');
      await expect(
        transactions.run(async (manager) => {
          await manager.save(NotificationRequest, requestInput());
          if (mode === 'throw') throw error;
          return Promise.reject(error);
        }),
      ).rejects.toBe(error);
      expect(await source.getRepository(NotificationRequest).count()).toBe(0);
    },
  );
});
