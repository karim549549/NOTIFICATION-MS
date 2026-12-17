import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { BaseQueryHandler } from '../../common/handlers/base-query.handler';
import { NotificationPreference } from '../entities/notification-preference.entity';
import { OptedOutUsersQuery } from '../interfaces/opted-out-users-query.interface';
import { PreferenceScope } from '../interfaces/preference-scope.interface';
import { SavePreferenceInput } from '../interfaces/save-preference.interface';

@Injectable()
export class NotificationPreferenceQueryHandler extends BaseQueryHandler {
  constructor(
    @InjectRepository(NotificationPreference)
    private readonly preferenceRepository: Repository<NotificationPreference>,
  ) {
    super();
  }

  async findOptedOutUserIds(query: OptedOutUsersQuery): Promise<string[]> {
    const rows = await this.preferenceRepository
      .createQueryBuilder('preference')
      .select('DISTINCT preference.user_id', 'userId')
      .where('preference.user_id = ANY(:userIds)', { userIds: query.userIds })
      .andWhere(
        '(preference.company_id = CAST(:companyId AS uuid) OR (CAST(:companyId AS uuid) IS NULL AND preference.company_id IS NULL))',
        { companyId: query.companyId },
      )
      .andWhere('preference.enabled = false')
      .andWhere(
        `((preference.category = :category AND preference.notification_key IS NULL)
          OR (preference.notification_key = :notificationKey AND preference.channel = :channel))`,
        {
          category: query.category,
          notificationKey: query.notificationKey,
          channel: query.channel,
        },
      )
      .getRawMany<{ userId: string }>();

    return rows.map((row) => row.userId);
  }

  findByScope(scope: PreferenceScope): Promise<NotificationPreference[]> {
    return this.preferenceRepository
      .createQueryBuilder('preference')
      .where('preference.user_id = :userId', { userId: scope.userId })
      .andWhere(
        'preference.company_id IS NOT DISTINCT FROM CAST(:companyId AS uuid)',
        { companyId: scope.companyId },
      )
      .getMany();
  }

  async upsert(input: SavePreferenceInput): Promise<void> {
    await this.preferenceRepository
      .createQueryBuilder()
      .insert()
      .into(NotificationPreference)
      .values(input)
      .orUpdate(
        ['enabled', 'updated_at'],
        ['user_id', 'company_id', 'category', 'notification_key', 'channel'],
      )
      .execute();
  }
}
