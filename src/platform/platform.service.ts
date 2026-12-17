import { Category } from '../contracts';
import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { TransactionManager } from '../common/services/transaction-manager.service';
import {
  DeleteNotificationsResponseDto,
  GetNotificationsResponseDto,
  MarkReadResponseDto,
  UnreadCountResponseDto,
} from './dto/notification.dto';
import { PlatformNotificationQueryHandler } from './handlers/platform-notification-query.handler';
import { NewNotificationGroup } from './interfaces/new-notification-group.interface';
import { PlatformNotificationFilters } from './interfaces/platform-notification-filters.interface';

@Injectable()
export class PlatformService {
  constructor(
    private readonly platformQueryHandler: PlatformNotificationQueryHandler,
    private readonly transactionManager: TransactionManager,
  ) {}

  createGroup(
    manager: EntityManager,
    group: NewNotificationGroup,
  ): Promise<void> {
    return this.platformQueryHandler.insertGroup(manager, group);
  }

  async list(
    userId: string,
    filters: PlatformNotificationFilters,
  ): Promise<GetNotificationsResponseDto> {
    const page = await this.platformQueryHandler.listForUser(userId, filters);
    return {
      ...page,
      items: page.items.map((item) => ({
        id: item.id,
        group: item.category,
        type: item.key,
        isRead: item.isRead,
        entities: item.entities,
        createdAt: item.createdAt.toISOString(),
      })),
    };
  }

  async unreadCount(
    userId: string,
    group?: Category,
  ): Promise<UnreadCountResponseDto> {
    const rows = await this.platformQueryHandler.countUnreadByCategory(userId);
    const groupCounts = Object.fromEntries(
      Object.values(Category).map((category) => [
        category,
        rows.find((row) => row.category === category)?.count ?? 0,
      ]),
    );
    const totalCount = rows.reduce((sum, row) => sum + row.count, 0);
    return {
      totalCount,
      groupCounts,
      ...(group === undefined ? {} : { count: groupCounts[group] }),
    };
  }

  archiveExpired(retentionDays: number): Promise<number> {
    return this.transactionManager.run((manager) =>
      this.platformQueryHandler.archiveOlderThan(manager, retentionDays),
    );
  }

  async markRead(
    userId: string,
    ids: readonly string[],
  ): Promise<MarkReadResponseDto> {
    const count = await this.platformQueryHandler.markRead(userId, ids);
    return { message: 'Notifications marked as read successfully', count };
  }

  async markAllRead(userId: string): Promise<MarkReadResponseDto> {
    const count = await this.platformQueryHandler.markAllRead(userId);
    return { message: 'All notifications marked as read successfully', count };
  }

  async remove(
    userId: string,
    ids: readonly string[],
  ): Promise<DeleteNotificationsResponseDto> {
    await this.transactionManager.run((manager) =>
      this.platformQueryHandler.archive(manager, userId, ids),
    );
    return { message: 'Notifications deleted successfully' };
  }
}
