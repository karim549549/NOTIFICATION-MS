import { InjectDrizzle } from '@nestjs/drizzle';
import { Injectable } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { Audience } from '../../contracts';
import type { Database, Transaction } from '../../database/database.types';
import {
  NewNotificationRequest,
  NotificationRequest,
  notificationRequests,
} from '../entities/notification-request.table';

@Injectable()
export class NotificationRequestQueryHandler {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async insertIfAbsent(
    tx: Transaction,
    input: NewNotificationRequest,
  ): Promise<string | null> {
    const rows = await tx
      .insert(notificationRequests)
      .values(input)
      .onConflictDoNothing()
      .returning({ id: notificationRequests.id });
    return rows[0]?.id ?? null;
  }

  async findByMessageAndAudience(
    messageId: string,
    audience: Audience,
  ): Promise<NotificationRequest | null> {
    const rows = await this.db
      .select()
      .from(notificationRequests)
      .where(
        and(
          eq(notificationRequests.messageId, messageId),
          eq(notificationRequests.audience, audience),
        ),
      );
    return rows[0] ?? null;
  }
}
