import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationGroup } from './entities/notification-group.entity';
import { PlatformNotificationArchive } from './entities/platform-notification-archive.entity';
import { PlatformNotification } from './entities/platform-notification.entity';
import { PlatformNotificationQueryHandler } from './handlers/platform-notification-query.handler';
import { PlatformRetentionJob } from './jobs/platform-retention.job';
import { PlatformController } from './platform.controller';
import { PlatformService } from './platform.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      NotificationGroup,
      PlatformNotification,
      PlatformNotificationArchive,
    ]),
  ],
  controllers: [PlatformController],
  providers: [
    PlatformNotificationQueryHandler,
    PlatformRetentionJob,
    PlatformService,
  ],
  exports: [PlatformService],
})
export class PlatformModule {}
