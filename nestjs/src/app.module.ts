import { Module } from '@nestjs/common';
import { SentryModule } from '@sentry/nestjs/setup';
import { AppConfigModule } from './config/app-config.module';
import { DatabaseModule } from './database/database.module';
import { DeliveryModule } from './delivery/delivery.module';
import { DispatcherModule } from './dispatcher/dispatcher.module';
import { HealthModule } from './health/health.module';
import { RabbitmqModule } from './rabbitmq/rabbitmq.module';
import { NotificationsModule } from './notifications/notifications.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    AppConfigModule,
    DatabaseModule,
    HealthModule,
    NotificationsModule,
    DeliveryModule,
    DispatcherModule,
    RabbitmqModule,
  ],
})
export class AppModule {}
