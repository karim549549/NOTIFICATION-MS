import { Injectable } from '@nestjs/common';
import type { Transaction } from '../database/database.types';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';
import { CreateNotificationRequestInput } from './interfaces/create-notification-request.interface';

@Injectable()
export class NotificationsService {
  constructor(
    private readonly requestQueryHandler: NotificationRequestQueryHandler,
  ) {}

  createRequest(
    tx: Transaction,
    input: CreateNotificationRequestInput,
  ): Promise<string | null> {
    return this.requestQueryHandler.insertIfAbsent(tx, input);
  }
}
