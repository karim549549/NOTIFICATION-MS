import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { SentryModule } from '@sentry/nestjs/setup';
import { ZodSerializerInterceptor } from 'nestjs-zod';
import { AppZodValidationPipe } from './common/pipes/app-zod-validation.pipe';
import { AuthModule } from './auth/auth.module';
import { AppConfigModule } from './config/app-config.module';
import { DatabaseModule } from './database/database.module';
import { DeliveryModule } from './delivery/delivery.module';
import { DispatcherModule } from './dispatcher/dispatcher.module';
import { HealthModule } from './health/health.module';
import { RabbitmqModule } from './rabbitmq/rabbitmq.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PlatformModule } from './platform/platform.module';
import { RedisModule } from './redis/redis.module';
import { PreferencesModule } from './preferences/preferences.module';
import { VerificationModule } from './verification/verification.module';

@Module({
  imports: [
    SentryModule.forRoot(),
    ScheduleModule.forRoot(),
    AppConfigModule,
    AuthModule,
    DatabaseModule,
    RedisModule,
    HealthModule,
    NotificationsModule,
    DeliveryModule,
    DispatcherModule,
    PlatformModule,
    RabbitmqModule,
    PreferencesModule,
    VerificationModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: AppZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
  ],
})
export class AppModule {}
