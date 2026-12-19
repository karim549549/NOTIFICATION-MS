import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import type { Channel, Locale } from '../../contracts';
import { notificationRequests } from '../../notifications/entities/notification-request.table';
import type { NotificationRequest } from '../../notifications/entities/notification-request.table';
import type { DeliveryStatus } from '../enums/delivery-status.enum';
import type { OutboundRecipient } from '../interfaces/outbound-recipient.interface';

export const outboundBatches = pgTable(
  'outbound_batch',
  {
    id: uuid().primaryKey().defaultRandom(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => notificationRequests.id, { onDelete: 'restrict' }),
    channel: varchar({ length: 20 }).$type<Channel>().notNull(),
    locale: varchar({ length: 2 }).$type<Locale>().notNull(),
    priority: integer().notNull(),
    recipients: jsonb().$type<OutboundRecipient[]>().notNull(),
    status: varchar({ length: 20 })
      .$type<DeliveryStatus>()
      .notNull()
      .default(sql`'pending'`),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastError: text('last_error'),
    providerMessageId: varchar('provider_message_id', { length: 255 }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    index('idx_outbound_batch_due')
      .on(table.priority.desc(), table.nextAttemptAt)
      .where(sql`${table.status} = 'pending'`),
    index('idx_outbound_batch_lease')
      .on(table.lockedUntil)
      .where(sql`${table.status} = 'sending'`),
    index('idx_outbound_batch_request').on(table.requestId),
    check('ck_outbound_batch_locale', sql`${table.locale} IN ('en', 'ar')`),
    check(
      'ck_outbound_batch_channel',
      sql`${table.channel} IN ('email', 'sms', 'whatsapp', 'push')`,
    ),
    check(
      'ck_outbound_batch_status',
      sql`${table.status} IN ('pending', 'sending', 'sent', 'dead', 'sandboxed')`,
    ),
  ],
);

export type OutboundBatch = typeof outboundBatches.$inferSelect;
export type ClaimedBatch = OutboundBatch & { request: NotificationRequest };
