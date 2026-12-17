import { Audience } from '../contracts';
import { PGlite } from '@electric-sql/pglite';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CreateNotificationTables1796817600000 } from '../database/migrations/1796817600000-create-notification-tables';
import { OutboundBatch } from '../delivery/entities/outbound-batch.entity';
import { NotificationRequest } from '../notifications/entities/notification-request.entity';
import { CreateNotificationRequestInput } from '../notifications/interfaces/create-notification-request.interface';
import { NotificationGroup } from '../platform/entities/notification-group.entity';
import { PlatformNotification } from '../platform/entities/platform-notification.entity';
import { PlatformNotificationArchive } from '../platform/entities/platform-notification-archive.entity';
import { NotificationPreference } from '../preferences/entities/notification-preference.entity';

export async function createSqlTestSource(): Promise<DataSource> {
  const db = new PGlite();
  await db.waitReady;
  class Connection extends EventEmitter {
    async query(sql: string, parameters: unknown[] = []) {
      const result = await db.query(sql, parameters);
      return {
        rows: result.rows,
        rowCount: result.affectedRows ?? result.rows.length,
        command: sql.trim().split(/\s+/)[0].toUpperCase(),
      };
    }
  }
  class Pool extends EventEmitter {
    connect(
      callback: (error: null, client: Connection, release: () => void) => void,
    ) {
      callback(null, new Connection(), () => undefined);
    }
    end(callback: () => void) {
      void db.close().then(callback);
    }
  }
  const source = new DataSource({
    type: 'postgres',
    driver: { Pool },
    database: 'postgres',
    installExtensions: false,
    synchronize: false,
    entities: [
      NotificationRequest,
      NotificationGroup,
      PlatformNotification,
      PlatformNotificationArchive,
      OutboundBatch,
      NotificationPreference,
    ],
    migrations: [CreateNotificationTables1796817600000],
  });
  await source.initialize();
  await source.runMigrations();
  return source;
}

export async function clearSqlTestSource(source: DataSource): Promise<void> {
  await source.query(
    'TRUNCATE notification_preference, outbound_batch, platform_notification_archive, platform_notification, notification_group, notification_request CASCADE',
  );
}

export function requestInput(
  overrides: Partial<CreateNotificationRequestInput> = {},
): CreateNotificationRequestInput {
  return {
    messageId: randomUUID(),
    audience: Audience.Company,
    key: 'event_cancelled',
    emailData: {
      eventTitle: { en: 'Event', ar: 'Event' },
      eventLocation: { en: 'Venue', ar: 'Venue' },
      startDate: '2026-01-01',
      link: 'https://example.test/event',
    },
    emailAttachments: null,
    priority: 5,
    occurredAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

export async function seedRequest(
  source: DataSource,
): Promise<NotificationRequest> {
  return source.getRepository(NotificationRequest).save(requestInput());
}
