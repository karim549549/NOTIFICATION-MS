export type DeliveryRetryDecision =
  { outcome: 'retry'; nextAttemptAt: Date } | { outcome: 'dead' };
