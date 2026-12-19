import { Injectable } from '@nestjs/common';
import { Mailer, MailError, MailTemplateError } from '@nestjs/mail';
import { notificationMails } from '../../mail/notification-mails';
import { PermanentDeliveryException } from '../exceptions/permanent-delivery.exception';
import { SendResult } from '../interfaces/send-result.interface';
import { EmailTransport, OutboundMessage } from './transports';

@Injectable()
export class MailerEmailTransport extends EmailTransport {
  readonly maxRecipientsPerBatch = 1;

  constructor(private readonly mailer: Mailer) {
    super();
  }

  async send(message: OutboundMessage): Promise<SendResult> {
    const [recipient] = message.recipients;
    try {
      const result = await this.mailer.send(
        notificationMails[message.notificationKey],
        {
          to: recipient.address,
          cc: recipient.cc?.map(({ address }) => address),
          bcc: recipient.bcc?.map(({ address }) => address),
          data: { ...message.data, ...recipient.personalization },
          locale: message.locale,
          attachments: message.attachments?.map(
            ({ content, filename, type }) => ({
              content: Buffer.from(content, 'base64'),
              filename,
              contentType: type,
            }),
          ),
          idempotencyKey: message.batchId,
        },
      );
      return {
        providerMessageId: result.providerMessageId ?? result.messageId,
      };
    } catch (error) {
      throw this.toDeliveryError(error);
    }
  }

  private toDeliveryError(error: unknown): Error {
    if (error instanceof MailTemplateError) {
      return new PermanentDeliveryException(error.message);
    }
    const code = error instanceof MailError ? error.code : undefined;
    const reason = `Mail could not be sent (code ${code ?? 'unknown'})`;
    return error instanceof MailError && error.permanent
      ? new PermanentDeliveryException(reason)
      : new Error(reason);
  }
}
