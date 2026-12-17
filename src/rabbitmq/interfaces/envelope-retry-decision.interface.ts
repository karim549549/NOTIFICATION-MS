export type EnvelopeRetryDecision =
  { outcome: 'retry'; delayMs: number } | { outcome: 'dead' };
