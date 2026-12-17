import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { passportJwtSecret } from 'jwks-rsa';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AppConfig } from '../config/configuration';
import { JwtUser } from './interfaces/jwt-user.interface';

interface CognitoClaims {
  sub: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    const { region, userPoolId } =
      config.getOrThrow<AppConfig['cognito']>('cognito');
    const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      issuer,
      algorithms: ['RS256'],
      secretOrKeyProvider: passportJwtSecret({
        jwksUri: `${issuer}/.well-known/jwks.json`,
        cache: true,
        rateLimit: true,
      }),
    });
  }

  validate(claims: CognitoClaims): JwtUser {
    return { userId: claims.sub };
  }
}
