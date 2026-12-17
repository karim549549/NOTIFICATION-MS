import { Injectable } from '@nestjs/common';
import { EmailSandboxDecision } from '../interfaces/email-sandbox-decision.interface';
import { EmailSandboxRequest } from '../interfaces/email-sandbox-request.interface';

@Injectable()
export class EmailSandboxPolicy {
  decide(request: EmailSandboxRequest): EmailSandboxDecision {
    return request.sandbox ? { outcome: 'sandbox' } : { outcome: 'send' };
  }
}
