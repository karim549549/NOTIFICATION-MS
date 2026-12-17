import { Global, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createKeyv } from '@keyv/redis';
import type { Keyv } from 'keyv';
import { AppConfig } from '../config/configuration';
import { REDIS_CACHE, RedisService } from './redis.service';

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CACHE,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Keyv => {
        const redis = config.getOrThrow<AppConfig['redis']>('redis');
        const credentials = redis.password
          ? `:${encodeURIComponent(redis.password)}@`
          : '';
        const protocol = redis.tls ? 'rediss' : 'redis';
        const url = `${protocol}://${credentials}${redis.host}:${redis.port}`;
        const cache = createKeyv(url);
        const logger = new Logger('RedisCache');
        cache.on('error', (error) => logger.warn('Redis error', error));
        return cache;
      },
    },
    RedisService,
  ],
  exports: [RedisService],
})
export class RedisModule {}
