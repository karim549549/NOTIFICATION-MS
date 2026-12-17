import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { JwtAuthGuard } from './jwt-auth.guard';
import { Public, IS_PUBLIC_KEY } from './public.decorator';
describe('jwt-auth.guard', () => {
  afterEach(() => jest.restoreAllMocks());
  it.each([false, true])(
    'delegates protected routes to Passport result %s',
    async (allowed) => {
      const context = {
        getClass: () => class Protected {},
        getHandler: () => function route() {},
      } as unknown as ExecutionContext;
      const base = AuthGuard('jwt').prototype as {
        canActivate(context: ExecutionContext): Promise<boolean>;
      };
      const spy = jest.spyOn(base, 'canActivate').mockResolvedValue(allowed);
      await expect(
        new JwtAuthGuard(new Reflector()).canActivate(context),
      ).resolves.toBe(allowed);
      expect(spy).toHaveBeenCalledWith(context);
    },
  );

  it('marks public classes and bypasses JWT authentication', () => {
    @Public()
    class PublicController {
      route() {
        return 'public';
      }
    }
    const context = {
      getClass: () => PublicController,
      getHandler: () => PublicController.prototype.route,
    } as unknown as ExecutionContext;
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, PublicController)).toBe(true);
    expect(new JwtAuthGuard(new Reflector()).canActivate(context)).toBe(true);
  });
});
