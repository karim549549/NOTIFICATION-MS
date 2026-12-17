import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'node:crypto';
import { Request } from 'express';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('apiKey');
    const received = context.switchToHttp().getRequest<Request>().headers[
      'x-api-key'
    ];
    if (!expected || typeof received !== 'string') {
      throw new UnauthorizedException();
    }

    const expectedBytes = Buffer.from(expected);
    const receivedBytes = Buffer.from(received);
    if (
      expectedBytes.length !== receivedBytes.length ||
      !timingSafeEqual(expectedBytes, receivedBytes)
    ) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
