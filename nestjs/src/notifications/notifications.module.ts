import { Module } from '@nestjs/common';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';
import { NotificationsService } from './notifications.service';

@Module({
  providers: [NotificationRequestQueryHandler, NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
