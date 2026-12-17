import { Injectable } from '@nestjs/common';
import { OtpRateLimitDecision } from '../interfaces/otp-rate-limit-decision.interface';

@Injectable()
export class OtpRateLimitPolicy {
  decide(count: number, limit: number): OtpRateLimitDecision {
    return count >= limit ? { outcome: 'block' } : { outcome: 'allow' };
  }
}
