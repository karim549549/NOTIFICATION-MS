import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DeliveryService } from './delivery.service';
import { OutboundBatch } from './entities/outbound-batch.entity';
import { EmailBatchValidationHandler } from './handlers/email-batch-validation.handler';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import { EmailTransport } from './integrations/email-transport';
import { SendgridEmailClient } from './integrations/sendgrid-email.client';
import { DeliveryChannelPolicy } from './policies/delivery-channel.policy';
import { EmailSandboxPolicy } from './policies/email-sandbox.policy';

@Module({
  imports: [TypeOrmModule.forFeature([OutboundBatch])],
  providers: [
    OutboundBatchQueryHandler,
    EmailBatchValidationHandler,
    EmailSandboxPolicy,
    DeliveryChannelPolicy,
    DeliveryService,
    { provide: EmailTransport, useClass: SendgridEmailClient },
  ],
  exports: [DeliveryService],
})
export class DeliveryModule {}
