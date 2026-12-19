import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Audience } from '../contracts';
import type { Database } from '../database/database.types';
import {
  NewNotificationRequest,
  NotificationRequest,
  notificationRequests,
} from '../notifications/entities/notification-request.table';

export interface TestDatabase {
  db: Database;
  close(): Promise<void>;
}

export async function createTestDatabase(): Promise<TestDatabase> {
  const db = drizzle();
  await migrate(db, {
    migrationsFolder: join(__dirname, '..', '..', 'drizzle'),
  });
  return { db: db as unknown as Database, close: () => db.$client.close() };
}

export async function clearTestDatabase({ db }: TestDatabase): Promise<void> {
  await db.execute(sql`TRUNCATE outbound_batch, notification_request CASCADE`);
}

export function requestInput(
  overrides: Partial<NewNotificationRequest> = {},
): NewNotificationRequest {
  return {
    messageId: randomUUID(),
    audience: Audience.Customer,
    key: 'order_confirmed',
    data: {
      orderNumber: 'A-100',
      total: '10.00',
      link: 'https://example.test/orders/A-100',
    },
    attachments: null,
    priority: 5,
    occurredAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

export async function seedRequest({
  db,
}: TestDatabase): Promise<NotificationRequest> {
  const [request] = await db
    .insert(notificationRequests)
    .values(requestInput())
    .returning();
  return request;
}
