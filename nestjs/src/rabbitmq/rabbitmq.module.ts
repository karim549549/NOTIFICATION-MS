import { Module } from '@nestjs/common';
import { IngestionModule } from '../ingestion/ingestion.module';
import { RabbitmqService } from './rabbitmq.service';
import { EnvelopeRetryPolicy } from './policies/envelope-retry.policy';

@Module({
  imports: [IngestionModule],
  providers: [RabbitmqService, EnvelopeRetryPolicy],
  exports: [RabbitmqService],
})
export class RabbitmqModule {}
