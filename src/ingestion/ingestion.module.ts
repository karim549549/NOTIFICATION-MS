import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { PlatformModule } from '../platform/platform.module';
import { PreferencesModule } from '../preferences/preferences.module';
import { EnvelopeValidationHandler } from './handlers/envelope-validation.handler';
import { IngestionService } from './ingestion.service';

@Module({
  imports: [
    NotificationsModule,
    PlatformModule,
    PreferencesModule,
    DeliveryModule,
  ],
  providers: [IngestionService, EnvelopeValidationHandler],
  exports: [IngestionService],
})
export class IngestionModule {}
