import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiKeyGuard } from './api-key.guard';
describe('api-key.guard', () => {
  it.each([
    ['dummy-key', 'dummy-key', true],
    ['dummy-key', undefined, false],
    [undefined, 'dummy-key', false],
    ['dummy-key', ['dummy-key'], false],
    ['dummy-key', 'short', false],
    ['dummy-key', 'wrong-key', false],
  ])(
    'checks configured API key and header types (%s, %s)',
    (expected, received, allowed) => {
      const guard = new ApiKeyGuard(new ConfigService({ apiKey: expected }));
      const context = {
        switchToHttp: () => ({
          getRequest: () => ({ headers: { 'x-api-key': received } }),
        }),
      } as unknown as ExecutionContext;
      if (allowed) expect(guard.canActivate(context)).toBe(true);
      else
        expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    },
  );
});
