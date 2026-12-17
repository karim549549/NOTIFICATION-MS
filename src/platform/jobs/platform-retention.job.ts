import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { AppConfig } from '../../config/configuration';
import { PlatformService } from '../platform.service';

@Injectable()
export class PlatformRetentionJob {
  private readonly logger = new Logger(PlatformRetentionJob.name);
  private readonly retentionDays: number;

  constructor(
    config: ConfigService,
    private readonly platformService: PlatformService,
  ) {
    this.retentionDays =
      config.getOrThrow<AppConfig['platform']>('platform').retentionDays;
  }

  @Cron('0 3 * * *', { name: 'platform-retention', timeZone: 'Asia/Riyadh' })
  async archiveExpired(): Promise<void> {
    try {
      const moved = await this.platformService.archiveExpired(
        this.retentionDays,
      );
      this.logger.log('Platform notifications archived', {
        moved,
        retentionDays: this.retentionDays,
      });
    } catch (error) {
      this.logger.error('Platform retention failed', error, {
        retentionDays: this.retentionDays,
      });
    }
  }
}
