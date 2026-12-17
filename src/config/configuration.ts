import { Env, parseEnv } from './env.schema';

export interface AppConfig {
  nodeEnv: Env['NODE_ENV'];
  port: number;
  database: {
    host: string;
    port: number;
    username: string;
    password: string;
    name: string;
    ssl: boolean;
    poolMax: number;
    statementTimeoutMs: number;
  };
  redis: {
    host: string;
    port: number;
    password?: string;
    tls: boolean;
  };
  rabbitmq: {
    uri: string;
    identityQueue: string;
    profileQueue: string;
    jobQueue: string;
    notificationQueue: string;
    notificationEnvelopeQueue: string;
    prefetch: number;
    retryDelaysMs: number[];
  };
  platform: {
    retentionDays: number;
  };
  dispatcher: {
    enabled: boolean;
    concurrency: number;
    batchSize: number;
    pollIntervalMs: number;
    leaseSeconds: number;
    recordSentAttempts: number;
    retryMaxAttempts: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
  };
  cognito: {
    region: string;
    userPoolId: string;
    clientId?: string;
  };
  ses: {
    region?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
  };
  sendgrid: {
    apiKey?: string;
    fromEmail?: string;
    maxAddressesPerBatch: number;
    maxRequestBytes: number;
    timeoutMs: number;
  };
  unifonic: {
    apiUrl: string;
    conversationsApiUrl: string;
    appSid?: string;
    senderId: string;
    publicKey?: string;
    secretKey?: string;
    correctCode?: string;
    incorrectCode?: string;
    expiredCode?: string;
    alreadyVerifiedCode?: string;
    smsEnabled: boolean;
    whatsappEnabled: boolean;
  };
  apiKey?: string;
  swaggerEnabled: boolean;
  corsAllowedOrigins: string[];
  allowUatTesting: boolean;
  sentry: {
    dsn?: string;
    environment: string;
    release?: string;
    tracesSampleRate: number;
  };
}

export function buildConfig(env: Env): AppConfig {
  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    database: {
      host: env.PG_HOST,
      port: env.PG_PORT,
      username: env.PG_USER,
      password: env.PG_PASSWORD,
      name: env.PG_DB,
      ssl: env.PG_SSL,
      poolMax: env.PG_POOL_MAX,
      statementTimeoutMs: env.PG_STATEMENT_TIMEOUT_MS,
    },
    redis: {
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD,
      tls: env.REDIS_TLS,
    },
    rabbitmq: {
      uri: env.RABBITMQ_URI,
      identityQueue: env.RABBITMQ_IDENTITY_QUEUE,
      profileQueue: env.RABBITMQ_PROFILE_QUEUE,
      jobQueue: env.RABBITMQ_JOB_QUEUE,
      notificationQueue: env.RABBITMQ_NOTIFICATION_QUEUE,
      notificationEnvelopeQueue: env.RABBITMQ_NOTIFICATION_ENVELOPE_QUEUE,
      prefetch: env.RABBITMQ_PREFETCH,
      retryDelaysMs: env.RABBITMQ_RETRY_DELAYS_MS,
    },
    platform: {
      retentionDays: env.PLATFORM_RETENTION_DAYS,
    },
    dispatcher: {
      enabled: env.DISPATCHER_ENABLED,
      concurrency: env.DISPATCHER_CONCURRENCY,
      batchSize: env.DISPATCHER_BATCH_SIZE,
      pollIntervalMs: env.DISPATCHER_POLL_INTERVAL_MS,
      leaseSeconds: env.DISPATCHER_LEASE_SECONDS,
      recordSentAttempts: env.DISPATCHER_RECORD_SENT_ATTEMPTS,
      retryMaxAttempts: env.DISPATCHER_RETRY_MAX_ATTEMPTS,
      retryBaseDelayMs: env.DISPATCHER_RETRY_BASE_DELAY_MS,
      retryMaxDelayMs: env.DISPATCHER_RETRY_MAX_DELAY_MS,
    },
    cognito: {
      region: env.AWS_COGNITO_REGION,
      userPoolId: env.COGNITO_USER_POOL_ID,
      clientId: env.COGNITO_CLIENT_ID,
    },
    ses: {
      region: env.AWS_SES_REGION,
      accessKeyId: env.AWS_SES_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SES_SECRET_ACCESS_KEY,
    },
    sendgrid: {
      apiKey: env.SENDGRID_API_KEY,
      fromEmail: env.SENDGRID_FROM_EMAIL,
      maxAddressesPerBatch: env.SENDGRID_MAX_ADDRESSES_PER_BATCH,
      maxRequestBytes: env.SENDGRID_MAX_REQUEST_BYTES,
      timeoutMs: env.SENDGRID_TIMEOUT_MS,
    },
    unifonic: {
      apiUrl: env.UNIFONIC_API_URL,
      conversationsApiUrl: env.UNIFONIC_CONVERSATIONS_API_URL,
      appSid: env.UNIFONIC_APP_SID,
      senderId: env.UNIFONIC_SENDER_ID,
      publicKey: env.UNIFONIC_PUBLIC_KEY,
      secretKey: env.UNIFONIC_SECRET_KEY,
      correctCode: env.UNIFONIC_CORRECT_CODE,
      incorrectCode: env.UNIFONIC_INCORRECT_CODE,
      expiredCode: env.UNIFONIC_EXPIRED_CODE,
      alreadyVerifiedCode: env.UNIFONIC_ALREADY_VERIFIED_CODE,
      smsEnabled: env.UNIFONIC_SMS_ENABLED,
      whatsappEnabled: env.UNIFONIC_WHATSAPP_ENABLED,
    },
    apiKey: env.API_KEY,
    swaggerEnabled: env.SWAGGER_ENABLED,
    corsAllowedOrigins: env.CORS_ALLOWED_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    allowUatTesting: env.ALLOW_UAT_TESTING,
    sentry: {
      dsn: env.SENTRY_DSN,
      environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
      release: env.SENTRY_RELEASE,
      tracesSampleRate: env.SENTRY_TRACES_SAMPLE_RATE,
    },
  };
}

const configuration = (): AppConfig => buildConfig(parseEnv(process.env));
export default configuration;
