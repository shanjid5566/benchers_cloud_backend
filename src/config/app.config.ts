import { registerAs } from '@nestjs/config';
import { validateEnv, ValidatedEnv } from './env.validation';

// Cache the validated environment once per process so repeated config reads stay cheap.
let cachedEnv: ValidatedEnv | null = null;

function getValidatedEnv(): ValidatedEnv {
  if (!cachedEnv) {
    cachedEnv = validateEnv(process.env);
  }
  return cachedEnv;
}

export const appConfig = registerAs('app', () => {
  const env = getValidatedEnv();

  return {
    nodeEnv: env.NODE_ENV,
    port: env.PORT,
    host: env.HOST,
    apiPrefix: env.API_PREFIX,
    logLevel: env.LOG_LEVEL,
    corsOrigins: env.corsOriginList,
    publicMediaBaseUrl: env.PUBLIC_MEDIA_BASE_URL,
    adminApiSecret: env.ADMIN_API_SECRET,
    driveFolderStrategy: env.DRIVE_FOLDER_STRATEGY,
    uploadSessionTtlSeconds: env.UPLOAD_SESSION_TTL_SECONDS,
    rateLimit: {
      windowSeconds: env.RATE_LIMIT_WINDOW_SECONDS,
      max: env.RATE_LIMIT_MAX,
      uploadMax: env.RATE_LIMIT_UPLOAD_MAX,
    },
  };
});

export const databaseConfig = registerAs('database', () => {
  const env = getValidatedEnv();

  return {
    url: env.DATABASE_URL,
    authToken: env.DATABASE_AUTH_TOKEN,
  };
});

export const cacheConfig = registerAs('cache', () => {
  const env = getValidatedEnv();

  return {
    valkeyUrl: env.VALKEY_URL,
  };
});

export const authConfig = registerAs('auth', () => {
  const env = getValidatedEnv();

  return {
    accessSecret: env.JWT_ACCESS_SECRET,
    accessTtl: env.JWT_ACCESS_TTL,
    refreshSecret: env.JWT_REFRESH_SECRET,
    refreshTtl: env.JWT_REFRESH_TTL,
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY,
    googleClientIds: (
    process.env.GOOGLE_ALLOWED_CLIENT_IDS ||
    process.env.GOOGLE_CLIENT_ID ||
    ''
  )
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean),
  };
});

export const googleDriveConfig = registerAs('googleDrive', () => {
  const env = getValidatedEnv();

  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_REDIRECT_URI,
    scopes: env.GOOGLE_OAUTH_SCOPES,
  };
});

export const mailConfig = registerAs('mail', () => {
  const env = getValidatedEnv();

  return {
    provider: env.MAIL_PROVIDER,
    from: env.MAIL_FROM,
    appWebUrl: env.APP_WEB_URL,
    smtp: {
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      user: env.SMTP_USER,
      pass: env.SMTP_PASS,
    },
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY,
  };
});