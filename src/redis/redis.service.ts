import { Inject, Injectable } from '@nestjs/common';
import type { Keyv } from 'keyv';
export const REDIS_CACHE = Symbol('REDIS_CACHE');

const OPERATION_TIMEOUT_MS = 5000;

@Injectable()
export class RedisService {
  constructor(@Inject(REDIS_CACHE) private readonly cache: Keyv) {}

  get<T>(key: string): Promise<T | undefined> {
    return this.withTimeout(this.cache.get<T>(key));
  }

  async set<T>(key: string, value: T, ttlMs: number): Promise<void> {
    const stored = await this.withTimeout(this.cache.set(key, value, ttlMs));
    if (!stored) throw new Error('Cache write failed');
  }

  async delete(key: string): Promise<void> {
    await this.withTimeout(this.cache.delete(key));
  }

  private async withTimeout<T>(operation: Promise<T>): Promise<T> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () =>
              reject(
                new Error(
                  `Cache operation timed out after ${OPERATION_TIMEOUT_MS}ms`,
                ),
              ),
            OPERATION_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
}
