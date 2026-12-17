import type { Keyv } from 'keyv';
import { RedisService } from './redis.service';

describe('RedisService', () => {
  let cache: jest.Mocked<{
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown, ttl: number): Promise<boolean>;
    delete(key: string): Promise<boolean>;
  }>;
  let service: RedisService;
  beforeEach(() => {
    jest.useFakeTimers();
    cache = { get: jest.fn(), set: jest.fn(), delete: jest.fn() };
    service = new RedisService(cache as unknown as Keyv);
  });
  afterEach(() => jest.useRealTimers());
  it.each([undefined, { code: '1234' }])(
    'returns cached value %j unchanged',
    async (value) => {
      cache.get.mockResolvedValue(value);
      await expect(service.get('key')).resolves.toBe(value);
      expect(cache.get).toHaveBeenCalledWith('key');
      expect(jest.getTimerCount()).toBe(0);
    },
  );
  it.each([true, false])('checks write acknowledgement %s', async (stored) => {
    cache.set.mockResolvedValue(stored);
    const result = service.set('key', { code: '1234' }, 1000);
    if (stored) await expect(result).resolves.toBeUndefined();
    else await expect(result).rejects.toThrow('Cache write failed');
    expect(cache.set).toHaveBeenCalledWith('key', { code: '1234' }, 1000);
    expect(jest.getTimerCount()).toBe(0);
  });
  it.each([true, false])(
    'deletes existing or missing keys: %s',
    async (deleted) => {
      cache.delete.mockResolvedValue(deleted);
      await expect(service.delete('key')).resolves.toBeUndefined();
      expect(cache.delete).toHaveBeenCalledWith('key');
    },
  );
  it.each(['get', 'set', 'delete'] as const)(
    'bounds %s to five seconds and clears its timer',
    async (operation) => {
      cache[operation].mockImplementation(
        () => new Promise<never>(() => undefined),
      );
      const result =
        operation === 'get'
          ? service.get('key')
          : operation === 'set'
            ? service.set('key', 1, 1000)
            : service.delete('key');
      const assertion = expect(result).rejects.toThrow(
        'Cache operation timed out after 5000ms',
      );
      await jest.advanceTimersByTimeAsync(5000);
      await assertion;
      expect(jest.getTimerCount()).toBe(0);
    },
  );
  it.each(['get', 'set', 'delete'] as const)(
    'preserves %s failures and clears its timer',
    async (operation) => {
      const error = new Error('unavailable');
      cache[operation].mockRejectedValue(error);
      const result =
        operation === 'get'
          ? service.get('key')
          : operation === 'set'
            ? service.set('key', 1, 1000)
            : service.delete('key');
      await expect(result).rejects.toBe(error);
      expect(jest.getTimerCount()).toBe(0);
    },
  );
});
