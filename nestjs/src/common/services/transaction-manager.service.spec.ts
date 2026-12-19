import { notificationRequests } from '../../notifications/entities/notification-request.table';
import {
  clearTestDatabase,
  createTestDatabase,
  requestInput,
  TestDatabase,
} from '../../testing/sql-test-source';
import { TransactionManager } from './transaction-manager.service';

describe('TransactionManager (Postgres)', () => {
  let database: TestDatabase;
  let transactions: TransactionManager;
  beforeAll(async () => {
    database = await createTestDatabase();
    transactions = new TransactionManager(database.db);
  }, 30000);
  beforeEach(() => clearTestDatabase(database));
  afterAll(() => database.close());

  const count = () => database.db.$count(notificationRequests);

  it('commits writes and returns the work result', async () => {
    const result = await transactions.run(async (tx) => {
      await tx.insert(notificationRequests).values(requestInput());
      return 'done';
    });
    expect(result).toBe('done');
    expect(await count()).toBe(1);
  });

  it('rolls back and preserves the original error', async () => {
    const error = new Error('work failed');
    await expect(
      transactions.run(async (tx) => {
        await tx.insert(notificationRequests).values(requestInput());
        throw error;
      }),
    ).rejects.toBe(error);
    expect(await count()).toBe(0);
  });
});
