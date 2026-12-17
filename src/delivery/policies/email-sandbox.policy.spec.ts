import { EmailSandboxPolicy } from './email-sandbox.policy';

describe('EmailSandboxPolicy', () => {
  it.each([
    [true, 'sandbox'],
    [false, 'send'],
  ])(
    'decides whether to hold a request with sandbox=%s',
    (sandbox, outcome) => {
      const request = Object.freeze({ sandbox });
      expect(new EmailSandboxPolicy().decide(request)).toEqual({ outcome });
      expect(request).toEqual({ sandbox });
    },
  );
});
