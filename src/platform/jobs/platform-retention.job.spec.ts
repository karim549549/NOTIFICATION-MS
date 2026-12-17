import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PlatformService } from '../platform.service';
import { PlatformRetentionJob } from './platform-retention.job';

describe('PlatformRetentionJob', () => {
  const config = new ConfigService({ platform: { retentionDays: 30 } });
  let platform: jest.Mocked<Pick<PlatformService, 'archiveExpired'>>;
  let log: jest.SpyInstance;
  let errorLog: jest.SpyInstance;
  beforeEach(() => {
    platform = { archiveExpired: jest.fn() };
    log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  const job = () =>
    new PlatformRetentionJob(config, platform as unknown as PlatformService);

  it('schedules the named retention job at 03:00 in Riyadh', () => {
    expect(
      Reflect.getMetadata(
        'SCHEDULE_CRON_OPTIONS',
        PlatformRetentionJob.prototype.archiveExpired,
      ),
    ).toEqual({
      cronTime: '0 3 * * *',
      name: 'platform-retention',
      timeZone: 'Asia/Riyadh',
    });
    expect(
      Reflect.getMetadata(
        'SCHEDULER_NAME',
        PlatformRetentionJob.prototype.archiveExpired,
      ),
    ).toBe('platform-retention');
  });

  it.each([0, 42])(
    'archives using configured retention and reports %i moved rows',
    async (moved) => {
      platform.archiveExpired.mockResolvedValue(moved);
      await expect(job().archiveExpired()).resolves.toBeUndefined();
      expect(platform.archiveExpired).toHaveBeenCalledTimes(1);
      expect(platform.archiveExpired).toHaveBeenCalledWith(30);
      expect(log).toHaveBeenCalledWith('Platform notifications archived', {
        moved,
        retentionDays: 30,
      });
      expect(errorLog).not.toHaveBeenCalled();
    },
  );

  it('reports a failed archive once with the original error and allows the next run', async () => {
    const error = new Error('database unavailable');
    platform.archiveExpired
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(2);
    const instance = job();
    await expect(instance.archiveExpired()).resolves.toBeUndefined();
    expect(errorLog).toHaveBeenCalledTimes(1);
    expect(errorLog).toHaveBeenCalledWith('Platform retention failed', error, {
      retentionDays: 30,
    });
    expect(log).not.toHaveBeenCalled();
    await instance.archiveExpired();
    expect(log).toHaveBeenCalledWith('Platform notifications archived', {
      moved: 2,
      retentionDays: 30,
    });
  });

  it('requires platform config when constructed', () => {
    expect(
      () =>
        new PlatformRetentionJob(
          new ConfigService(),
          platform as unknown as PlatformService,
        ),
    ).toThrow();
  });
});
