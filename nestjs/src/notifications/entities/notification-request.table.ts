import { sql } from 'drizzle-orm';
import {
  check,
  integer,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { Attachment, Audience, NotificationKey } from '../../contracts';
import type { NotificationData } from '../interfaces/notification-payloads.interface';

export const notificationRequests = pgTable(
  'notification_request',
  {
    id: uuid().primaryKey().defaultRandom(),
    messageId: uuid('message_id').notNull(),
    audience: varchar({ length: 20 }).$type<Audience>().notNull(),
    key: varchar({ length: 150 }).$type<NotificationKey>().notNull(),
    data: jsonb().$type<NotificationData>().notNull(),
    attachments: jsonb().$type<Attachment[]>(),
    priority: integer().notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique('uq_notification_request_message_audience').on(
      table.messageId,
      table.audience,
    ),
    check(
      'ck_notification_request_audience',
      sql`${table.audience} IN ('customer', 'merchant', 'admin')`,
    ),
  ],
);

export type NotificationRequest = typeof notificationRequests.$inferSelect;
export type NewNotificationRequest = typeof notificationRequests.$inferInsert;
