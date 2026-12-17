import {
  HealthCheckService,
  HealthIndicatorService,
  TypeOrmHealthIndicator,
  HealthCheckResult,
} from '@nestjs/terminus';
import { RedisService } from '../redis/redis.service';
import { HealthService } from './health.service';

describe('Health', () => {
  it.each([true, false])(
    'checks database and reports Redis availability %s',
    async (available) => {
      const up = jest.fn().mockReturnValue({ redis: { status: 'up' } });
      const down = jest.fn().mockReturnValue({ redis: { status: 'down' } });
      const indicators = {
        check: jest.fn().mockReturnValue({ up, down }),
      } satisfies jest.Mocked<Pick<HealthIndicatorService, 'check'>>;
      const database = {
        pingCheck: jest.fn().mockResolvedValue({ database: { status: 'up' } }),
      } satisfies jest.Mocked<Pick<TypeOrmHealthIndicator, 'pingCheck'>>;
      const redis = { set: jest.fn() } satisfies jest.Mocked<
        Pick<RedisService, 'set'>
      >;
      if (available) redis.set.mockResolvedValue(undefined);
      else redis.set.mockRejectedValue(new Error('offline'));
      const health = {
        check: jest.fn(
          async (checks: Parameters<HealthCheckService['check']>[0]) => {
            const results = await Promise.all(
              checks.map((check) => {
                if (typeof check !== 'function')
                  throw new Error('Expected callback');
                return check();
              }),
            );
            return {
              status: available ? 'ok' : 'error',
              details: Object.assign({}, ...results),
            } as HealthCheckResult;
          },
        ),
      };
      const service = new HealthService(
        health as unknown as HealthCheckService,
        database as unknown as TypeOrmHealthIndicator,
        indicators as unknown as HealthIndicatorService,
        redis as unknown as RedisService,
      );
      expect(health.check).not.toHaveBeenCalled();
      expect(await service.ready()).toEqual({
        status: available ? 'ok' : 'error',
        details: {
          database: { status: 'up' },
          redis: { status: available ? 'up' : 'down' },
        },
      });
      expect(database.pingCheck).toHaveBeenCalledWith('database');
      expect(redis.set).toHaveBeenCalledWith('health_check', 1, 1000);
      expect(indicators.check).toHaveBeenCalledWith('redis');
      expect(available ? up : down).toHaveBeenCalledWith();
    },
  );
});
