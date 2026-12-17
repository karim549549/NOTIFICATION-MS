import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationPreference } from './entities/notification-preference.entity';
import { NotificationPreferenceQueryHandler } from './handlers/notification-preference-query.handler';
import { PreferenceValidationHandler } from './handlers/preference-validation.handler';
import { PreferencesController } from './preferences.controller';
import { PreferencesService } from './preferences.service';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationPreference])],
  controllers: [PreferencesController],
  providers: [
    NotificationPreferenceQueryHandler,
    PreferenceValidationHandler,
    PreferencesService,
  ],
  exports: [PreferencesService],
})
export class PreferencesModule {}
