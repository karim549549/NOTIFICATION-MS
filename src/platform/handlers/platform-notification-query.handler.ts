import { Category } from '../../contracts';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  EntityManager,
  In,
  IsNull,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';
import {
  BaseQueryHandler,
  PaginatedResponse,
} from '../../common/handlers/base-query.handler';
import { NotificationGroup } from '../entities/notification-group.entity';
import { PlatformNotificationArchive } from '../entities/platform-notification-archive.entity';
import { PlatformNotification } from '../entities/platform-notification.entity';
import { NewNotificationGroup } from '../interfaces/new-notification-group.interface';
import { PlatformNotificationFilters } from '../interfaces/platform-notification-filters.interface';
import { PlatformNotificationView } from '../interfaces/platform-notification-view.interface';
import { UnreadCategoryCount } from '../interfaces/unread-category-count.interface';

const INSERT_CHUNK_SIZE = 1000;

@Injectable()
export class PlatformNotificationQueryHandler extends BaseQueryHandler {
  constructor(
    @InjectRepository(PlatformNotification)
    private readonly platformRepository: Repository<PlatformNotification>,
    @InjectRepository(NotificationGroup)
    private readonly groupRepository: Repository<NotificationGroup>,
  ) {
    super();
  }

  async insertGroup(
    manager: EntityManager,
    group: NewNotificationGroup,
  ): Promise<void> {
    const inserted = await manager
      .createQueryBuilder()
      .insert()
      .into(NotificationGroup)
      .values({
        requestId: group.requestId,
        key: group.key,
        category: group.category,
        companyId: group.companyId,
        entities: group.entities,
      })
      .returning('id')
      .execute();
    const groupId = (inserted.raw as { id: string }[])[0].id;

    await Promise.all(
      this.chunk(group.userIds, INSERT_CHUNK_SIZE).map((users) =>
        manager
          .createQueryBuilder()
          .insert()
          .into(PlatformNotification)
          .values(
            users.map((userId) => ({
              groupId,
              userId,
              category: group.category,
              companyId: group.companyId,
            })),
          )
          .orIgnore()
          .execute(),
      ),
    );
  }

  async listForUser(
    userId: string,
    filters: PlatformNotificationFilters,
  ): Promise<PaginatedResponse<PlatformNotificationView>> {
    const { page, limit, offset } = this.validatePaginationParams(
      filters.page,
      filters.limit,
    );

    if (filters.isRead !== undefined) {
      const [rows, total] = await Promise.all([
        this.inboxQuery(userId, filters, filters.isRead)
          .orderBy('platform.createdAt', 'DESC')
          .skip(offset)
          .take(limit)
          .getMany(),
        this.countRows(this.inboxQuery(userId, filters, filters.isRead)),
      ]);
      return this.buildPaginatedResponse(
        await this.toViews(rows),
        total,
        page,
        limit,
      );
    }

    const [unread, read] = await Promise.all([
      this.countRows(this.inboxQuery(userId, filters, false)),
      this.countRows(this.inboxQuery(userId, filters, true)),
    ]);

    const unreadRows =
      offset < unread
        ? await this.inboxQuery(userId, filters, false)
            .orderBy('platform.createdAt', 'DESC')
            .skip(offset)
            .take(Math.min(limit, unread - offset))
            .getMany()
        : [];
    const missing = limit - unreadRows.length;
    const readRows =
      missing > 0 && read > 0
        ? await this.inboxQuery(userId, filters, true)
            .orderBy('platform.createdAt', 'DESC')
            .skip(Math.max(0, offset - unread))
            .take(missing)
            .getMany()
        : [];

    return this.buildPaginatedResponse(
      await this.toViews([...unreadRows, ...readRows]),
      unread + read,
      page,
      limit,
    );
  }

  async countUnreadByCategory(userId: string): Promise<UnreadCategoryCount[]> {
    const rows = await this.platformRepository
      .createQueryBuilder('platform')
      .select('platform.category', 'category')
      .addSelect('COUNT(*)::int', 'count')
      .where('platform.userId = :userId', { userId })
      .andWhere('platform.readAt IS NULL')
      .groupBy('platform.category')
      .getRawMany<{ category: Category; count: number }>();
    return rows.map((row) => ({ category: row.category, count: row.count }));
  }

  private async countRows(
    query: SelectQueryBuilder<PlatformNotification>,
  ): Promise<number> {
    const row = await query
      .select('COUNT(*)::int', 'count')
      .getRawOne<{ count: number }>();
    return row?.count ?? 0;
  }

  private inboxQuery(
    userId: string,
    filters: PlatformNotificationFilters,
    isRead: boolean,
  ): SelectQueryBuilder<PlatformNotification> {
    const query = this.platformRepository
      .createQueryBuilder('platform')
      .where('platform.userId = :userId', { userId })
      .andWhere(
        isRead ? 'platform.readAt IS NOT NULL' : 'platform.readAt IS NULL',
      );
    if (filters.category) {
      query.andWhere('platform.category = :category', {
        category: filters.category,
      });
    }
    if (filters.companyId) {
      query.andWhere('platform.companyId = :companyId', {
        companyId: filters.companyId,
      });
    }
    return query;
  }

  private async toViews(
    rows: PlatformNotification[],
  ): Promise<PlatformNotificationView[]> {
    if (rows.length === 0) return [];

    const groups = await this.groupRepository.find({
      select: { id: true, key: true, entities: true },
      where: { id: In([...new Set(rows.map((row) => row.groupId))]) },
    });
    const byId = new Map(groups.map((group) => [group.id, group]));

    return rows.flatMap((row) => {
      const group = byId.get(row.groupId);
      if (!group) return [];
      return [
        {
          id: row.id,
          category: row.category,
          key: group.key,
          isRead: row.readAt !== null,
          entities: group.entities,
          createdAt: row.createdAt,
        },
      ];
    });
  }

  async markRead(userId: string, ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;

    const result = await this.platformRepository.update(
      { id: In([...ids]), userId, readAt: IsNull() },
      { readAt: () => 'now()' },
    );
    return result.affected ?? 0;
  }

  async archiveOlderThan(
    manager: EntityManager,
    olderThanDays: number,
  ): Promise<number> {
    await manager.query('SET LOCAL statement_timeout = 0');
    const rows: { count: number }[] = await manager.query(
      `WITH expired AS (
         SELECT id FROM platform_notification
         WHERE created_at < now() - make_interval(days => $1)
         FOR UPDATE SKIP LOCKED
       ), moved AS (
         DELETE FROM platform_notification p USING expired
         WHERE p.id = expired.id
         RETURNING p.id, p.group_id, p.user_id, p.category, p.company_id, p.read_at
       ), archived AS (
         INSERT INTO platform_notification_archive
           (id, group_id, user_id, category, company_id, read_at)
         SELECT id, group_id, user_id, category, company_id, read_at FROM moved
         RETURNING 1
       )
       SELECT count(*)::int AS count FROM archived`,
      [olderThanDays],
    );
    return rows[0]?.count ?? 0;
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.platformRepository.update(
      { userId, readAt: IsNull() },
      { readAt: () => 'now()' },
    );
    return result.affected ?? 0;
  }

  async archive(
    manager: EntityManager,
    userId: string,
    ids: readonly string[],
  ): Promise<number> {
    if (ids.length === 0) return 0;

    const removed = await manager
      .createQueryBuilder()
      .delete()
      .from(PlatformNotification)
      .where('id IN (:...ids) AND user_id = :userId', { ids, userId })
      .returning('id, group_id, user_id, category, company_id, read_at')
      .execute();

    const rows = removed.raw as {
      id: string;
      group_id: string;
      user_id: string;
      category: Category;
      company_id: string | null;
      read_at: Date | null;
    }[];
    if (rows.length === 0) return 0;

    await manager
      .createQueryBuilder()
      .insert()
      .into(PlatformNotificationArchive)
      .values(
        rows.map((row) => ({
          id: row.id,
          groupId: row.group_id,
          userId: row.user_id,
          category: row.category,
          companyId: row.company_id,
          readAt: row.read_at,
        })),
      )
      .execute();
    return rows.length;
  }
}
