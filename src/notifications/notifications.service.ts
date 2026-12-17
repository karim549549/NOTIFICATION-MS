import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';
import { CreateNotificationRequestInput } from './interfaces/create-notification-request.interface';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly requestQueryHandler: NotificationRequestQueryHandler,
  ) {}

  createRequest(
    manager: EntityManager,
    input: CreateNotificationRequestInput,
  ): Promise<string | null> {
    return this.requestQueryHandler.insertIfAbsent(manager, input);
  }
}
