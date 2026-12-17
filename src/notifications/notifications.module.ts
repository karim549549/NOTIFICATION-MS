import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationRequest } from './entities/notification-request.entity';
import { NotificationRequestQueryHandler } from './handlers/notification-request-query.handler';
import { NotificationsService } from './notifications.service';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationRequest])],
  providers: [NotificationRequestQueryHandler, NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
