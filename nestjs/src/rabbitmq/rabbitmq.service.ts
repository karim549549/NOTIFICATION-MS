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
import { ZodError } from 'zod';
import { AppConfig } from '../config/configuration';
import { InvalidEnvelopeException } from '../ingestion/exceptions/invalid-envelope.exception';
import { IngestionService } from '../ingestion/ingestion.service';
import { envelopeSchema } from './dto/envelope.dto';
import { EnvelopeRetryPolicy } from './policies/envelope-retry.policy';

const ATTEMPT_HEADER = 'x-attempt';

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

  private get mainQueue(): string {
    return this.settings.notificationEnvelopeQueue;
  }

  private get deadLetterQueue(): string {
    return `${this.mainQueue}-dlq`;
  }

  private retryQueue(delayMs: number): string {
    return `${this.mainQueue}.retry.${delayMs}`;
  }

  async onApplicationBootstrap(): Promise<void> {
    this.connection = connect([this.settings.uri]);
    this.connection.on('connectFailed', ({ err }) =>
      this.logger.warn('RabbitMQ connection failed', { reason: err.message }),
    );
    this.connection.on('disconnect', ({ err }) =>
      this.logger.warn('RabbitMQ disconnected', { reason: err.message }),
    );
    this.channel = this.connection.createChannel({
      confirm: true,
      setup: (channel: ConfirmChannel) => this.startConsuming(channel),
    });
    this.channel.on('error', (error: Error) =>
      this.logger.error('RabbitMQ consumer setup failed', error),
    );
    await this.channel.waitForConnect();
    this.logger.log('Consuming envelope queue', {
      queue: this.mainQueue,
      prefetch: this.settings.prefetch,
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  private async startConsuming(channel: ConfirmChannel): Promise<void> {
    await channel.assertQueue(this.mainQueue, { durable: true });
    // A retry queue has no consumer. Its TTL is a timer: when it expires,
    // RabbitMQ dead-letters the message back onto the main queue.
    const delays = [...new Set(this.settings.retryDelaysMs)];
    await Promise.all(
      delays.map((delay) =>
        channel.assertQueue(this.retryQueue(delay), {
          durable: true,
          arguments: {
            'x-message-ttl': delay,
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': this.mainQueue,
          },
        }),
      ),
    );
    await channel.assertQueue(this.deadLetterQueue, { durable: true });
    await channel.prefetch(this.settings.prefetch);
    await channel.consume(
      this.mainQueue,
      (message) => {
        if (message) void this.onMessage(channel, message);
      },
      { noAck: false },
    );
  }

  private async onMessage(
    channel: ConfirmChannel,
    message: ConsumeMessage,
  ): Promise<void> {
    let messageId: string | undefined = message.properties.messageId;
    try {
      const envelope = this.parse(message);
      messageId = envelope.messageId;
      await this.ingestionService.ingest(envelope);
    } catch (error) {
      await this.onFailure(channel, message, error, messageId);
      return;
    }
    channel.ack(message);
  }

  private parse(message: ConsumeMessage): NotificationEnvelope {
    let body: unknown;
    try {
      body = JSON.parse(message.content.toString('utf8'));
    } catch {
      throw new SyntaxError('Envelope is not valid JSON');
    }
    return envelopeSchema.parse(body) as NotificationEnvelope;
  }

  private async onFailure(
    channel: ConfirmChannel,
    message: ConsumeMessage,
    error: unknown,
    messageId: string | undefined,
  ): Promise<void> {
    const { permanent, reason } = this.retryPolicy.classify(error);
    const attempts = this.attemptOf(message);
    const decision = this.retryPolicy.decide(attempts, permanent);
    const retrying = decision.outcome === 'retry';
    const destination = retrying
      ? this.retryQueue(decision.delayMs)
      : this.deadLetterQueue;
    const headers = this.headersFor(
      message,
      retrying ? attempts + 1 : undefined,
    );

    try {
      await this.publish(channel, destination, message, headers);
    } catch (publishError) {
      this.logger.warn(
        'Envelope transfer failed, requeueing',
        ...this.asArgs(publishError),
        { messageId, attempts, reason: 'publish-failure' },
      );
      channel.nack(message, false, true);
      return;
    }

    // Acknowledge only after the broker confirmed the copy, so a crash in
    // between duplicates the message instead of losing it.
    channel.ack(message);
    const safeError = this.withoutProducerValues(error);
    const context = { messageId, attempts, reason };
    if (retrying) {
      this.logger.warn(
        'Envelope retry scheduled',
        ...this.asArgs(safeError),
        context,
      );
    } else {
      this.logger.error(
        'Envelope dead-lettered',
        ...this.asArgs(safeError),
        context,
      );
    }
  }

  private attemptOf(message: ConsumeMessage): number {
    const header: unknown = message.properties.headers?.[ATTEMPT_HEADER];
    return typeof header === 'number' &&
      Number.isSafeInteger(header) &&
      header > 0
      ? header
      : 1;
  }

  private headersFor(
    message: ConsumeMessage,
    nextAttempt: number | undefined,
  ): Record<string, unknown> {
    const headers = { ...message.properties.headers };
    delete headers[ATTEMPT_HEADER];
    if (nextAttempt !== undefined) headers[ATTEMPT_HEADER] = nextAttempt;
    return headers;
  }

  private publish(
    channel: ConfirmChannel,
    destination: string,
    message: ConsumeMessage,
    headers: Record<string, unknown>,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      channel.sendToQueue(
        destination,
        message.content,
        { ...message.properties, headers, persistent: true },
        (publishError: unknown) => {
          if (!publishError) resolve();
          else if (publishError instanceof Error) reject(publishError);
          else reject(new Error('Broker refused the publish'));
        },
      );
    });
  }

  private asArgs(error: unknown): Error[] {
    return error instanceof Error ? [error] : [];
  }

  // Validation errors quote the producer's values, so keep only the error
  // name and stack frames before logging or reporting to Sentry.
  private withoutProducerValues(error: unknown): unknown {
    if (!(
      error instanceof ZodError || error instanceof InvalidEnvelopeException
    )) {
      return error;
    }
    const safe = new Error('Envelope validation failed');
    safe.name = error.name;
    const frames = (error.stack ?? '')
      .split('\n')
      .filter((line) => /^\s+at /.test(line));
    safe.stack = [`${safe.name}: ${safe.message}`, ...frames].join('\n');
    return safe;
  }
}
