import { Audience } from '../../contracts';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import { BaseQueryHandler } from '../../common/handlers/base-query.handler';
import { NotificationRequest } from '../entities/notification-request.entity';
import { CreateNotificationRequestInput } from '../interfaces/create-notification-request.interface';

@Injectable()
export class NotificationRequestQueryHandler extends BaseQueryHandler {
  constructor(
    @InjectRepository(NotificationRequest)
    private readonly requestRepository: Repository<NotificationRequest>,
  ) {
    super();
  }

  async insertIfAbsent(
    manager: EntityManager,
    input: CreateNotificationRequestInput,
  ): Promise<string | null> {
    const result = await manager
      .createQueryBuilder()
      .insert()
      .into(NotificationRequest)
      .values(input)
      .orIgnore()
      .returning('id')
      .execute();

    const rows = result.raw as { id: string }[];
    return rows[0]?.id ?? null;
  }

  findByMessageAndAudience(
    messageId: string,
    audience: Audience,
  ): Promise<NotificationRequest | null> {
    return this.requestRepository.findOne({ where: { messageId, audience } });
  }
}
