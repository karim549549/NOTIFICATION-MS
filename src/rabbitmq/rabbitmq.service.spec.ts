import {
  Audience,
  EntityKind,
  buildEnvelope,
  eventCancelled,
} from '../contracts';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  connect,
  ChannelWrapper,
  AmqpConnectionManager,
} from 'amqp-connection-manager';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { QueryFailedError } from 'typeorm';
import { InvalidEnvelopeException } from '../ingestion/exceptions/invalid-envelope.exception';
import { IngestionService } from '../ingestion/ingestion.service';
import { EnvelopeRetryPolicy } from './policies/envelope-retry.policy';
import { RabbitmqService } from './rabbitmq.service';

jest.mock('amqp-connection-manager', () => ({ connect: jest.fn() }));

describe('RabbitmqService', () => {
  const ingest: jest.Mocked<Pick<IngestionService, 'ingest'>> = {
    ingest: jest.fn(),
  };
  const channel: jest.Mocked<
    Pick<
      ConfirmChannel,
      'assertQueue' | 'prefetch' | 'consume' | 'ack' | 'nack' | 'sendToQueue'
    >
  > = {
    assertQueue: jest.fn(),
    prefetch: jest.fn(),
    consume: jest.fn(),
    ack: jest.fn(),
    nack: jest.fn(),
    sendToQueue: jest.fn(),
  };
  const wrapper: jest.Mocked<
    Pick<ChannelWrapper, 'waitForConnect' | 'close' | 'on'>
  > = {
    waitForConnect: jest.fn(),
    close: jest.fn(),
    on: jest.fn(),
  };
  const connection: jest.Mocked<
    Pick<AmqpConnectionManager, 'createChannel' | 'close' | 'on'>
  > = {
    createChannel: jest.fn(),
    close: jest.fn(),
    on: jest.fn(),
  };
  const settings = {
    uri: 'amqp://dummy',
    notificationEnvelopeQueue: 'queue',
    prefetch: 5,
    retryDelaysMs: [30000, 300000, 1800000],
  };
  let config: ConfigService;
  let policy: EnvelopeRetryPolicy;
  let service: RabbitmqService;
  let consume: (message: ConsumeMessage | null) => void;
  const envelope = buildEnvelope(
    eventCancelled,
    {
      audiences: {
        [Audience.JobSeeker]: {
          inApp: {
            groups: [
              { recipients: ['u'], entities: { [EntityKind.Event]: 'e' } },
            ],
          },
        },
      },
    },
    { messageId: 'message', occurredAt: '2026-12-13T10:00:00Z' },
  );
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const messageOf = (
    content = JSON.stringify(envelope),
    headers?: Record<string, unknown>,
  ): ConsumeMessage =>
    ({
      content: Buffer.from(content),
      properties: {
        messageId: 'broker-message',
        headers,
        contentType: 'application/json',
        correlationId: 'correlation',
      },
    }) as ConsumeMessage;
  const queryError = (code: unknown) =>
    new QueryFailedError(
      'insert',
      [],
      Object.assign(new Error('database failure'), { code }),
    );

  beforeEach(async () => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    config = new ConfigService({ rabbitmq: { ...settings } });
    policy = new EnvelopeRetryPolicy(config);
    jest.spyOn(policy, 'decide');
    (connect as jest.MockedFunction<typeof connect>).mockReturnValue(
      connection as unknown as ReturnType<typeof connect>,
    );
    connection.createChannel.mockImplementation((options) => {
      const setup = options!.setup as (ch: ConfirmChannel) => Promise<void>;
      wrapper.waitForConnect.mockImplementation(() =>
        setup(channel as unknown as ConfirmChannel),
      );
      return wrapper as unknown as ChannelWrapper;
    });
    channel.consume.mockImplementation(async (_queue, callback) => {
      consume = callback;
      return { consumerTag: 'consumer' };
    });
    channel.sendToQueue.mockImplementation(
      (_queue, _content, _options, callback) => {
        callback!(null, {});
        return true;
      },
    );
    service = new RabbitmqService(
      config,
      ingest as unknown as IngestionService,
      policy,
    );
    await service.onApplicationBootstrap();
  });
  afterEach(() => jest.restoreAllMocks());

  it.each(['connectFailed', 'disconnect'])('warns on %s', (event) => {
    const listener = connection.on.mock.calls.find(
      ([name]) => name === event,
    )![1] as (args: { err: Error }) => void;
    listener({ err: new Error('broker unavailable') });
    expect(Logger.prototype.warn).toHaveBeenCalledWith(
      event === 'connectFailed'
        ? 'RabbitMQ connection failed'
        : 'RabbitMQ disconnected',
      { reason: 'broker unavailable' },
    );
  });
  it('reports setup errors with the Error', () => {
    const error = new Error('setup failed');
    const listener = wrapper.on.mock.calls[0][1] as (error: Error) => void;
    expect(wrapper.on.mock.calls[0][0]).toBe('error');
    listener(error);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'RabbitMQ consumer setup failed',
      error,
    );
  });
  it('declares the main queue unchanged, each delay queue and DLQ before consuming on a confirm channel', () => {
    expect(connect).toHaveBeenCalledWith(['amqp://dummy']);
    expect(connection.createChannel).toHaveBeenCalledWith({
      confirm: true,
      setup: expect.any(Function),
    });
    expect(channel.assertQueue.mock.calls).toEqual([
      ['queue', { durable: true }],
      ...settings.retryDelaysMs.map((delay) => [
        `queue.retry.${delay}`,
        {
          durable: true,
          arguments: {
            'x-message-ttl': delay,
            'x-dead-letter-exchange': '',
            'x-dead-letter-routing-key': 'queue',
          },
        },
      ]),
      ['queue-dlq', { durable: true }],
    ]);
    expect(channel.prefetch).toHaveBeenCalledWith(5);
    expect(channel.consume).toHaveBeenCalledWith(
      'queue',
      expect.any(Function),
      { noAck: false },
    );
    expect(channel.assertQueue.mock.invocationCallOrder.at(-1)).toBeLessThan(
      channel.consume.mock.invocationCallOrder[0],
    );
  });
  it('declares one queue per distinct configured delay', async () => {
    config.set('rabbitmq.retryDelaysMs', [7, 7, 9]);
    channel.assertQueue.mockClear();
    await service.onApplicationBootstrap();
    expect(channel.assertQueue.mock.calls.map(([name]) => name)).toEqual([
      'queue',
      'queue.retry.7',
      'queue.retry.9',
      'queue-dlq',
    ]);
  });
  it('closes resources in order and allows shutdown before bootstrap', async () => {
    await new RabbitmqService(
      config,
      ingest as unknown as IngestionService,
      policy,
    ).onApplicationShutdown();
    await service.onApplicationShutdown();
    expect(wrapper.close).toHaveBeenCalledTimes(1);
    expect(connection.close).toHaveBeenCalledTimes(1);
    expect(wrapper.close.mock.invocationCallOrder[0]).toBeLessThan(
      connection.close.mock.invocationCallOrder[0],
    );
  });
  it('ignores consumer cancellation', async () => {
    consume(null);
    await flush();
    expect(ingest.ingest).not.toHaveBeenCalled();
    expect(channel.ack).not.toHaveBeenCalled();
    expect(channel.nack).not.toHaveBeenCalled();
  });
  it('waits for successful storage before acknowledging', async () => {
    let finish: () => void = () => undefined;
    ingest.ingest.mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    const message = messageOf();
    consume(message);
    await flush();
    expect(ingest.ingest).toHaveBeenCalledWith(envelope);
    expect(channel.ack).not.toHaveBeenCalled();
    finish();
    await flush();
    expect(channel.ack).toHaveBeenCalledWith(message);
    expect(channel.sendToQueue).not.toHaveBeenCalled();
    expect(channel.nack).not.toHaveBeenCalled();
  });
  it.each([
    ['definition', new InvalidEnvelopeException('unknown key'), true],
    ['syntax', new SyntaxError('syntax'), true],
    ['data exception', queryError('22001'), true],
    ['constraint exception', queryError('23502'), true],
    ['unique constraint', queryError('23505'), true],
    ['serialization', queryError('40001'), false],
    ['connection', queryError('08006'), false],
    ['missing postgres code', queryError(undefined), false],
    ['numeric postgres code', queryError(22001), false],
    ['plain object with postgres code', { code: '22001' }, false],
    ['generic Error', new Error('database down'), false],
    ['type Error', new TypeError('type'), false],
    ['string', 'failure', false],
    ['undefined', undefined, false],
    ['null', null, false],
    ['number', 0, false],
  ] as const)(
    'routes %s to its policy decision',
    async (_name, error, permanent) => {
      ingest.ingest.mockRejectedValue(error);
      const message = messageOf(undefined, { trace: 'trace', 'x-attempt': 1 });
      consume(message);
      await flush();
      expect(policy.decide).toHaveBeenCalledWith(1, permanent);
      expect(channel.sendToQueue).toHaveBeenCalledWith(
        permanent ? 'queue-dlq' : 'queue.retry.30000',
        message.content,
        expect.objectContaining({
          persistent: true,
          headers: permanent
            ? { trace: 'trace' }
            : { trace: 'trace', 'x-attempt': 2 },
        }),
        expect.any(Function),
      );
      const logger = permanent ? Logger.prototype.error : Logger.prototype.warn;
      expect(logger).toHaveBeenCalledWith(
        permanent ? 'Envelope dead-lettered' : 'Envelope retry scheduled',
        ...(error instanceof InvalidEnvelopeException
          ? [
              expect.objectContaining({
                name: error.name,
                message: 'Envelope validation failed',
              }),
            ]
          : error instanceof Error
            ? [error]
            : []),
        {
          messageId: 'message',
          attempts: 1,
          reason: permanent ? 'permanent-failure' : 'intake-failure',
        },
      );
      expect(Logger.prototype.error).toHaveBeenCalledTimes(permanent ? 1 : 0);
      expect(channel.ack).toHaveBeenCalledWith(message);
      expect(channel.nack).not.toHaveBeenCalled();
    },
  );
  it.each([
    ['{ "secret@example.test":', 'permanent-failure'],
    ['{}', 'schema-validation'],
  ])(
    'dead-letters malformed input %s without logging the body',
    async (body, reason) => {
      const message = messageOf(body);
      consume(message);
      await flush();
      expect(ingest.ingest).not.toHaveBeenCalled();
      expect(channel.sendToQueue).toHaveBeenCalledWith(
        'queue-dlq',
        message.content,
        expect.objectContaining({ headers: {}, persistent: true }),
        expect.any(Function),
      );
      expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
      expect(Logger.prototype.error).toHaveBeenCalledWith(
        'Envelope dead-lettered',
        expect.any(Error),
        { messageId: 'broker-message', attempts: 1, reason },
      );
      const loggedError = jest.mocked(Logger.prototype.error).mock
        .calls[0][1] as Error;
      expect(loggedError.message).not.toContain('secret@example.test');
      expect(channel.ack).toHaveBeenCalledWith(message);
    },
  );
  it.each([
    [1, 'queue.retry.30000', 2],
    [2, 'queue.retry.300000', 3],
    [3, 'queue.retry.1800000', 4],
    [4, 'queue-dlq', undefined],
    [10, 'queue-dlq', undefined],
  ])(
    'uses the configured retry sequence at attempt %i',
    async (attempt, destination, nextAttempt) => {
      ingest.ingest.mockRejectedValue(new Error('offline'));
      const message = messageOf(undefined, { 'x-attempt': attempt });
      consume(message);
      await flush();
      expect(channel.sendToQueue).toHaveBeenCalledWith(
        destination,
        message.content,
        expect.objectContaining({
          headers:
            nextAttempt === undefined ? {} : { 'x-attempt': nextAttempt },
        }),
        expect.any(Function),
      );
      expect(message.properties.headers).toEqual({ 'x-attempt': attempt });
      expect(channel.ack).toHaveBeenCalledWith(message);
    },
  );
  it.each([
    undefined,
    null,
    '2',
    0,
    -1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
    {},
    true,
  ])('starts at attempt 1 for invalid header %j', async (header) => {
    ingest.ingest.mockRejectedValue(new Error('offline'));
    consume(messageOf(undefined, { 'x-attempt': header }));
    await flush();
    expect(policy.decide).toHaveBeenCalledWith(1, false);
  });
  it.each([false, true])(
    'waits for publish confirmation before ack (permanent=%s), retaining raw bytes and properties',
    async (permanent) => {
      ingest.ingest.mockRejectedValue(
        permanent
          ? new InvalidEnvelopeException('invalid')
          : new Error('offline'),
      );
      let confirm: (error: unknown) => void = () => undefined;
      channel.sendToQueue.mockImplementation((_q, _c, _o, callback) => {
        confirm = (error) => callback!(error, {});
        return false;
      });
      const message = messageOf(` \n${JSON.stringify(envelope)}\t`, {
        'x-attempt': 1,
        trace: 'trace',
      });
      consume(message);
      await flush();
      expect(channel.ack).not.toHaveBeenCalled();
      expect(channel.nack).not.toHaveBeenCalled();
      expect(Logger.prototype.error).not.toHaveBeenCalled();
      expect(channel.sendToQueue.mock.calls[0][1]).toBe(message.content);
      expect(channel.sendToQueue.mock.calls[0][2]).toMatchObject({
        contentType: 'application/json',
        correlationId: 'correlation',
        messageId: 'broker-message',
        persistent: true,
      });
      confirm(null);
      await flush();
      expect(channel.ack).toHaveBeenCalledTimes(1);
      expect(channel.ack).toHaveBeenCalledWith(message);
      expect(Logger.prototype.error).toHaveBeenCalledTimes(permanent ? 1 : 0);
    },
  );
  it.each([false, true])(
    'requeues a failed transfer without a false dead-letter alert (permanent=%s)',
    async (permanent) => {
      ingest.ingest.mockRejectedValue(
        permanent
          ? new InvalidEnvelopeException('invalid')
          : new Error('offline'),
      );
      const error = new Error('publish rejected');
      channel.sendToQueue.mockImplementation((_q, _c, _o, callback) => {
        callback!(error, {});
        return true;
      });
      const message = messageOf();
      consume(message);
      await flush();
      expect(channel.nack).toHaveBeenCalledWith(message, false, true);
      expect(channel.ack).not.toHaveBeenCalled();
      expect(Logger.prototype.error).not.toHaveBeenCalled();
      expect(Logger.prototype.warn).toHaveBeenCalledWith(
        'Envelope transfer failed, requeueing',
        error,
        { messageId: 'message', attempts: 1, reason: 'publish-failure' },
      );
    },
  );
  it.each([new Error('channel closed'), 'failure'])(
    'requeues synchronous publish exceptions %j',
    async (error) => {
      ingest.ingest.mockRejectedValue(new Error('offline'));
      channel.sendToQueue.mockImplementation(() => {
        throw error;
      });
      const message = messageOf();
      consume(message);
      await flush();
      expect(channel.nack).toHaveBeenCalledWith(message, false, true);
      expect(channel.ack).not.toHaveBeenCalled();
      expect(Logger.prototype.warn).toHaveBeenCalledWith(
        'Envelope transfer failed, requeueing',
        ...(error instanceof Error ? [error] : []),
        { messageId: 'message', attempts: 1, reason: 'publish-failure' },
      );
    },
  );
  it('replays a DLQ message with a fresh retry budget', async () => {
    ingest.ingest.mockRejectedValue(new Error('offline'));
    const message = messageOf(undefined, { 'x-attempt': 4 });
    consume(message);
    await flush();
    const published = channel.sendToQueue.mock.calls[0];
    const replay = {
      ...message,
      properties: { ...message.properties, ...published[2] },
    } as ConsumeMessage;
    consume(replay);
    await flush();
    expect(policy.decide).toHaveBeenLastCalledWith(1, false);
    expect(channel.sendToQueue).toHaveBeenLastCalledWith(
      'queue.retry.30000',
      replay.content,
      expect.objectContaining({ headers: { 'x-attempt': 2 } }),
      expect.any(Function),
    );
  });
  it('reports an exhausted non-Error failure using only safe context', async () => {
    ingest.ingest.mockRejectedValue({ address: 'secret@example.test' });
    consume(messageOf(undefined, { 'x-attempt': 4 }));
    await flush();
    expect(Logger.prototype.error).toHaveBeenCalledTimes(1);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      'Envelope dead-lettered',
      {
        messageId: 'message',
        attempts: 4,
        reason: 'intake-failure',
      },
    );
  });
  it.each([true, false])(
    'removes producer values from definition errors (stack=%s)',
    async (withStack) => {
      const error = new InvalidEnvelopeException(
        'Unknown key: secret@example.test',
      );
      if (!withStack) error.stack = undefined;
      ingest.ingest.mockRejectedValue(error);
      consume(messageOf());
      await flush();
      const logged = jest.mocked(Logger.prototype.error).mock
        .calls[0][1] as Error;
      expect(logged).toBeInstanceOf(Error);
      expect(logged.name).toBe(error.name);
      expect(logged.message).toBe('Envelope validation failed');
      expect(logged.stack).not.toContain('secret@example.test');
      if (withStack) expect(logged.stack).toContain('at ');
    },
  );
  it('propagates bootstrap and shutdown failures', async () => {
    const error = new Error('connection failed');
    connection.createChannel.mockReturnValue(
      wrapper as unknown as ChannelWrapper,
    );
    wrapper.waitForConnect.mockRejectedValue(error);
    await expect(service.onApplicationBootstrap()).rejects.toBe(error);
    wrapper.close.mockRejectedValue(error);
    await expect(service.onApplicationShutdown()).rejects.toBe(error);
    expect(connection.close).not.toHaveBeenCalled();
  });
  it.each(['assertQueue', 'prefetch', 'consume'] as const)(
    'propagates setup failure at %s',
    async (operation) => {
      const error = new Error('setup failed');
      channel[operation].mockRejectedValue(error);
      await expect(service.onApplicationBootstrap()).rejects.toBe(error);
    },
  );
  it('propagates connection close failure', async () => {
    const error = new Error('connection close failed');
    connection.close.mockRejectedValue(error);
    await expect(service.onApplicationShutdown()).rejects.toBe(error);
    expect(wrapper.close).toHaveBeenCalledTimes(1);
  });
});
