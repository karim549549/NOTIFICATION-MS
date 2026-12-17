jest.mock('jwks-rsa', () => ({
  passportJwtSecret: jest.fn(
    () =>
      (
        _request: unknown,
        _token: string,
        done: (error: Error | null, key: string) => void,
      ) =>
        done(null, mockPublicKey),
  ),
}));
import { generateKeyPairSync, sign } from 'node:crypto';
import type { Request } from 'express';
const { publicKey: mockPublicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
function token(claims: Record<string, unknown>, key = privateKey): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT' }),
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: 'user-123',
      iss: 'https://cognito-idp.dummy-region.amazonaws.com/dummy-pool',
      exp: Math.floor(Date.now() / 1000) + 300,
      ...claims,
    }),
  ).toString('base64url');
  const body = `${header}.${payload}`;
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

import { passportJwtSecret } from 'jwks-rsa';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';
describe('jwt.strategy', () => {
  it('restricts verification to expiring RS256 tokens from the configured Cognito pool', () => {
    const strategy = new JwtStrategy(
      new ConfigService({
        cognito: { region: 'eu-test-1', userPoolId: 'pool' },
      }),
    );
    expect(passportJwtSecret).toHaveBeenLastCalledWith({
      jwksUri:
        'https://cognito-idp.eu-test-1.amazonaws.com/pool/.well-known/jwks.json',
      cache: true,
      rateLimit: true,
    });
    const configured = strategy as unknown as {
      _verifOpts: {
        issuer: string;
        algorithms: string[];
        ignoreExpiration: boolean;
      };
      _jwtFromRequest(request: {
        headers: Record<string, string>;
      }): string | null;
    };
    expect(configured._verifOpts).toEqual({
      issuer: 'https://cognito-idp.eu-test-1.amazonaws.com/pool',
      algorithms: ['RS256'],
      ignoreExpiration: false,
    });
    expect(
      configured._jwtFromRequest({
        headers: { authorization: 'Bearer token' },
      }),
    ).toBe('token');
    expect(
      configured._jwtFromRequest({ headers: { authorization: 'Basic token' } }),
    ).toBeNull();
  });
  it('fails immediately when Cognito configuration is missing', () => {
    expect(() => new JwtStrategy(new ConfigService())).toThrow('cognito');
  });

  it('maps verified Cognito subject to the user identity', () => {
    const strategy = new JwtStrategy(
      new ConfigService({
        cognito: { region: 'dummy-region', userPoolId: 'dummy-pool' },
      }),
    );
    expect(strategy.validate({ sub: 'user-123' })).toEqual({
      userId: 'user-123',
    });
  });

  it.each([
    [{}, true],
    [{ exp: 1 }, false],
    [{ iss: 'https://wrong-issuer.invalid' }, false],
  ] as const)(
    'authenticates locally signed JWT claims %j (allowed=%s)',
    async (claims, allowed) => {
      const strategy = new JwtStrategy(
        new ConfigService({
          cognito: { region: 'dummy-region', userPoolId: 'dummy-pool' },
        }),
      );
      const success = jest.fn<
        ReturnType<JwtStrategy['success']>,
        Parameters<JwtStrategy['success']>
      >();
      strategy.success = success;
      const fail = jest.fn<
        ReturnType<JwtStrategy['fail']>,
        Parameters<JwtStrategy['fail']>
      >();
      strategy.fail = fail;
      strategy.authenticate({
        headers: { authorization: `Bearer ${token(claims)}` },
      } as Request);
      await new Promise<void>((resolve) => setImmediate(resolve));
      if (allowed) {
        expect(success).toHaveBeenCalledWith({ userId: 'user-123' }, undefined);
        expect(fail).not.toHaveBeenCalled();
      } else {
        expect(fail).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'exp' in claims ? 'TokenExpiredError' : 'JsonWebTokenError',
          }),
        );
        expect(success).not.toHaveBeenCalled();
      }
    },
  );
  it.each([undefined, 'Bearer malformed'])(
    'rejects absent or malformed JWT %s',
    async (authorization) => {
      const strategy = new JwtStrategy(
        new ConfigService({
          cognito: { region: 'dummy-region', userPoolId: 'dummy-pool' },
        }),
      );
      const fail = jest.fn<
        ReturnType<JwtStrategy['fail']>,
        Parameters<JwtStrategy['fail']>
      >();
      strategy.fail = fail;
      const success = jest.fn<
        ReturnType<JwtStrategy['success']>,
        Parameters<JwtStrategy['success']>
      >();
      strategy.success = success;
      strategy.authenticate({
        headers: { ...(authorization ? { authorization } : {}) },
      } as Request);
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(fail).toHaveBeenCalledWith(
        expect.objectContaining({
          message: authorization ? 'jwt malformed' : 'No auth token',
        }),
      );
      expect(success).not.toHaveBeenCalled();
    },
  );
});
