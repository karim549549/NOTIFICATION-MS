import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { SendResult } from '../interfaces/send-result.interface';
import { ChannelTransport, OutboundMessage } from './transports';

@Injectable()
export class LoggingTransport extends ChannelTransport {
  readonly maxRecipientsPerBatch = 500;
  private readonly logger = new Logger(LoggingTransport.name);

  send(message: OutboundMessage): Promise<SendResult> {
    this.logger.log('No provider configured, batch logged only', {
      batchId: message.batchId,
      notificationKey: message.notificationKey,
      recipients: message.recipients.length,
    });
    return Promise.resolve({ providerMessageId: `log_${randomUUID()}` });
  }
}
