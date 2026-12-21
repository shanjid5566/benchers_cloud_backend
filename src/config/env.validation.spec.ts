import { validateEnv } from './env.validation';

const baseEnv = {
  CORS_ORIGINS: 'http://localhost:3000, tauri://localhost ',
  DATABASE_URL: 'file:./dev.db',
  JWT_ACCESS_SECRET: 'access-secret-1234567890',
  JWT_REFRESH_SECRET: 'refresh-secret-1234567890',
  TOKEN_ENCRYPTION_KEY:
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  ADMIN_API_SECRET: 'super-admin-secret',
  PUBLIC_MEDIA_BASE_URL: 'http://localhost:3000',
};

describe('validateEnv', () => {
  it('parses valid local SQLite config and trims CORS origins', () => {
    const env = validateEnv(baseEnv);

    expect(env.DATABASE_URL).toBe('file:./dev.db');
    expect(env.corsOriginList).toEqual([
      'http://localhost:3000',
      'tauri://localhost',
    ]);
  });

  it('throws when libsql:// URL is missing DATABASE_AUTH_TOKEN', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        DATABASE_URL: 'libsql://benchers-db.turso.io',
        DATABASE_AUTH_TOKEN: '',
      }),
    ).toThrow(/DATABASE_AUTH_TOKEN/);
  });

  it('throws when TOKEN_ENCRYPTION_KEY is not 64 hex chars', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        TOKEN_ENCRYPTION_KEY: 'too-short',
      }),
    ).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it('requires SMTP credentials when SMTP mail delivery is selected', () => {
    expect(() =>
      validateEnv({
        ...baseEnv,
        MAIL_PROVIDER: 'smtp',
      }),
    ).toThrow(/SMTP_HOST, SMTP_USER, and SMTP_PASS/);
  });
});