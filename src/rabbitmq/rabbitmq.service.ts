import { NotificationEnvelope } from '../contracts';
import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelWrapper, connect } from 'amqp-connection-manager';
import type { AmqpConnectionManager } from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { QueryFailedError } from 'typeorm';
import { ZodError } from 'zod';
import { AppConfig } from '../config/configuration';
import { InvalidEnvelopeException } from '../ingestion/exceptions/invalid-envelope.exception';
import { IngestionService } from '../ingestion/ingestion.service';
import { envelopeSchema } from './dto/envelope.dto';
import { EnvelopeRetryPolicy } from './policies/envelope-retry.policy';

@Injectable()
export class RabbitmqService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RabbitmqService.name);
  private connection?: AmqpConnectionManager;
  private channel?: ChannelWrapper;
  private readonly settings: AppConfig['rabbitmq'];

  constructor(
    config: ConfigService,
    private readonly ingestionService: IngestionService,
    private readonly retryPolicy: EnvelopeRetryPolicy,
  ) {
    this.settings = config.getOrThrow<AppConfig['rabbitmq']>('rabbitmq');
  }

  async onApplicationBootstrap(): Promise<void> {
    const rabbitmq = this.settings;
    this.connection = connect([rabbitmq.uri]);
    this.connection.on('connectFailed', ({ err }) =>
      this.logger.warn('RabbitMQ connection failed', { reason: err.message }),
    );
    this.connection.on('disconnect', ({ err }) =>
      this.logger.warn('RabbitMQ disconnected', { reason: err.message }),
    );
    this.channel = this.connection.createChannel({
      confirm: true,
      setup: async (channel: ConfirmChannel) => {
        await channel.assertQueue(rabbitmq.notificationEnvelopeQueue, {
          durable: true,
        });
        await Promise.all(
          [...new Set(rabbitmq.retryDelaysMs)].map((delay) =>
            channel.assertQueue(
              `${rabbitmq.notificationEnvelopeQueue}.retry.${delay}`,
              {
                durable: true,
                arguments: {
                  'x-message-ttl': delay,
                  'x-dead-letter-exchange': '',
                  'x-dead-letter-routing-key':
                    rabbitmq.notificationEnvelopeQueue,
                },
              },
            ),
          ),
        );
        await channel.assertQueue(`${rabbitmq.notificationEnvelopeQueue}-dlq`, {
          durable: true,
        });
        await channel.prefetch(rabbitmq.prefetch);
        await channel.consume(
          rabbitmq.notificationEnvelopeQueue,
          (message) => {
            if (message) void this.onMessage(channel, message);
          },
          { noAck: false },
        );
      },
    });
    this.channel.on('error', (error: Error) =>
      this.logger.error('RabbitMQ consumer setup failed', error),
    );
    await this.channel.waitForConnect();
    this.logger.log('Consuming envelope queue', {
      queue: rabbitmq.notificationEnvelopeQueue,
      prefetch: rabbitmq.prefetch,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  private async onMessage(
    channel: ConfirmChannel,
    message: ConsumeMessage,
  ): Promise<void> {
    let messageId: string | undefined = message.properties.messageId;
    try {
      let body: unknown;
      try {
        body = JSON.parse(message.content.toString('utf8'));
      } catch {
        throw new SyntaxError('Envelope is not valid JSON');
      }
      const parsed = envelopeSchema.parse(body);
      messageId = parsed.messageId;
      await this.ingestionService.ingest(parsed as NotificationEnvelope);
    } catch (error) {
      const code: unknown =
        error instanceof QueryFailedError ? error.driverError.code : undefined;
      const permanent =
        error instanceof SyntaxError ||
        error instanceof InvalidEnvelopeException ||
        error instanceof ZodError ||
        (typeof code === 'string' && /^(22|23)/.test(code));
      await this.onFailure(
        channel,
        message,
        error,
        permanent,
        messageId,
        this.reasonOf(error, permanent),
      );
      return;
    }
    channel.ack(message);
  }

  private reasonOf(error: unknown, permanent: boolean): string {
    if (error instanceof ZodError) return 'schema-validation';
    return permanent ? 'permanent-failure' : 'intake-failure';
  }

  private async onFailure(
    channel: ConfirmChannel,
    message: ConsumeMessage,
    error: unknown,
    permanent: boolean,
    messageId: string | undefined,
    reason: string,
  ): Promise<void> {
    let reportedError = error;
    if (
      error instanceof ZodError ||
      error instanceof InvalidEnvelopeException
    ) {
      const safe = new Error('Envelope validation failed');
      safe.name = error.name;
      const frames = (error.stack ?? '')
        .split('\n')
        .filter((line) => /^\s+at /.test(line));
      safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n');
      reportedError = safe;
    }
    const header: unknown = message.properties.headers?.['x-attempt'];
    const attempts =
      typeof header === 'number' && Number.isSafeInteger(header) && header > 0
        ? header
        : 1;
    const decision = this.retryPolicy.decide(attempts, permanent);
    const headers = { ...message.properties.headers };
    delete headers['x-attempt'];
    const queue = this.settings.notificationEnvelopeQueue;
    const destination =
      decision.outcome === 'retry'
        ? `${queue}.retry.${decision.delayMs}`
        : `${queue}-dlq`;
    if (decision.outcome === 'retry') headers['x-attempt'] = attempts + 1;

    try {
      await new Promise<void>((resolve, reject) => {
        channel.sendToQueue(
          destination,
          message.content,
          {
            ...message.properties,
            headers,
            persistent: true,
          },
          (publishError: unknown) => {
            if (!publishError) resolve();
            else if (publishError instanceof Error) reject(publishError);
            else reject(new Error('Broker refused the publish'));
          },
        );
      });
    } catch (publishError) {
      this.logger.warn(
        'Envelope transfer failed, requeueing',
        ...(publishError instanceof Error ? [publishError] : []),
        { messageId, attempts, reason: 'publish-failure' },
      );
      channel.nack(message, false, true);
      return;
    }

    channel.ack(message);
    const context = { messageId, attempts, reason };
    if (decision.outcome === 'retry') {
      this.logger.warn(
        'Envelope retry scheduled',
        ...(reportedError instanceof Error ? [reportedError] : []),
        context,
      );
    } else {
      this.logger.error(
        'Envelope dead-lettered',
        ...(reportedError instanceof Error ? [reportedError] : []),
        context,
      );
    }
  }
}
