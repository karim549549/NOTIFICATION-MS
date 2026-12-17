import * as Sentry from '@sentry/nestjs';
import { parseEnv } from '../../config/env.schema';

export function initSentry(): void {
  const env = parseEnv(process.env);
  if (!env.SENTRY_DSN) return;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
  });
}
