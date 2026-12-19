import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { DispatcherService } from './dispatcher.service';
import { DispatcherJob } from './jobs/dispatcher.job';
import { DeliveryRetryPolicy } from './policies/delivery-retry.policy';

@Module({
  imports: [DeliveryModule],
  providers: [DispatcherJob, DispatcherService, DeliveryRetryPolicy],
})
export class DispatcherModule {}
