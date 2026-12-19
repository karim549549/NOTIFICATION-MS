import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DispatcherService } from '../dispatcher.service';
import { DispatcherJob } from './dispatcher.job';

describe('DispatcherJob', () => {
  let dispatcher: jest.Mocked<Pick<DispatcherService, 'processBatch'>>;
  let job: DispatcherJob;
  let errorLog: jest.SpyInstance;
  const create = (enabled = true, concurrency = 2) =>
    new DispatcherJob(
      new ConfigService({
        dispatcher: {
          enabled,
          concurrency,
          batchSize: 10,
          pollIntervalMs: 1000,
        },
      }),
      dispatcher as unknown as DispatcherService,
    );

  beforeEach(() => {
    jest.useFakeTimers();
    dispatcher = { processBatch: jest.fn().mockResolvedValue(0) };
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    if (job) await job.onModuleDestroy();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not schedule when disabled', async () => {
    job = create(false);
    job.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(10000);
    expect(dispatcher.processBatch).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
    expect(Logger.prototype.log).not.toHaveBeenCalled();
  });

  it.each([1, 2, 4])(
    'runs %i pollers and waits a full interval after an empty round',
    async (concurrency) => {
      job = create(true, concurrency);
      job.onApplicationBootstrap();
      expect(jest.getTimerCount()).toBe(concurrency);
      await jest.advanceTimersByTimeAsync(0);
      expect(dispatcher.processBatch).toHaveBeenCalledTimes(concurrency);
      await jest.advanceTimersByTimeAsync(999);
      expect(dispatcher.processBatch).toHaveBeenCalledTimes(concurrency);
      await jest.advanceTimersByTimeAsync(1);
      expect(dispatcher.processBatch).toHaveBeenCalledTimes(concurrency * 2);
      expect(Logger.prototype.log).toHaveBeenCalledWith(
        `Started ${concurrency} dispatcher pollers, batch 10`,
      );
    },
  );

  it('schedules the next round immediately after finding work', async () => {
    dispatcher.processBatch.mockResolvedValueOnce(3);
    job = create(true, 1);
    job.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(1);
    expect(dispatcher.processBatch).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(999);
    expect(dispatcher.processBatch).toHaveBeenCalledTimes(2);
  });

  it('logs a failed round and resumes after the poll interval', async () => {
    const error = new Error('database offline');
    dispatcher.processBatch.mockRejectedValueOnce(error);
    job = create(true, 1);
    job.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    expect(errorLog).toHaveBeenCalledWith('Dispatcher round failed', error);
    await jest.advanceTimersByTimeAsync(999);
    expect(dispatcher.processBatch).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(dispatcher.processBatch).toHaveBeenCalledTimes(2);
  });

  it('clears pending timers on shutdown', async () => {
    job = create();
    job.onApplicationBootstrap();
    await job.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(10000);
    expect(dispatcher.processBatch).not.toHaveBeenCalled();
  });

  it('waits for all in-flight rounds and prevents their rescheduling', async () => {
    const finishes: ((count: number) => void)[] = [];
    dispatcher.processBatch.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          finishes.push(resolve);
        }),
    );
    job = create();
    job.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(0);
    expect(finishes).toHaveLength(2);
    let stopped = false;
    const shutdown = job.onModuleDestroy().then(() => {
      stopped = true;
    });
    finishes[0](1);
    await Promise.resolve();
    expect(stopped).toBe(false);
    finishes[1](0);
    await shutdown;
    expect(stopped).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
    await jest.advanceTimersByTimeAsync(10000);
    expect(dispatcher.processBatch).toHaveBeenCalledTimes(2);
  });
});
