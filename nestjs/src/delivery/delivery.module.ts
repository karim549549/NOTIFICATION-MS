import { Module } from '@nestjs/common';
import { DeliveryService } from './delivery.service';
import { OutboundBatchQueryHandler } from './handlers/outbound-batch-query.handler';
import { NotificationMailModule } from '../mail/notification-mail.module';
import { LoggingTransport } from './integrations/logging.transport';
import { MailerEmailTransport } from './integrations/mailer-email.transport';
import {
  EmailTransport,
  PushTransport,
  SmsTransport,
  WhatsappTransport,
} from './integrations/transports';

@Module({
  imports: [NotificationMailModule],
  providers: [
    OutboundBatchQueryHandler,
    DeliveryService,
    { provide: EmailTransport, useClass: MailerEmailTransport },
    { provide: SmsTransport, useClass: LoggingTransport },
    { provide: WhatsappTransport, useClass: LoggingTransport },
    { provide: PushTransport, useClass: LoggingTransport },
  ],
  exports: [DeliveryService],
})
export class DeliveryModule {}
