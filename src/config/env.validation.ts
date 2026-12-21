import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().trim().min(1).default("0.0.0.0"),
  API_PREFIX: z.string().trim().min(1).default("api"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  CORS_ORIGINS: z.string().trim().min(1),

  DATABASE_URL: z.string().trim().min(1),
  DATABASE_AUTH_TOKEN: z.string().trim().optional().default(""),

  VALKEY_URL: z.string().trim().optional().default(""),

  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_ACCESS_TTL: z.string().trim().min(1).default("15m"),
  JWT_REFRESH_SECRET: z.string().min(16),
  JWT_REFRESH_TTL: z.string().trim().min(1).default("30d"),
  JWT_ISSUER: z.string().trim().min(1).default("benchers-cloud"),
  JWT_AUDIENCE: z.string().trim().min(1).default("benchers-clients"),

  GOOGLE_CLIENT_ID: z.string().trim().optional().default(""),
  GOOGLE_CLIENT_SECRET: z.string().trim().optional().default(""),
  GOOGLE_REDIRECT_URI: z.string().trim().optional().default(""),
  GOOGLE_OAUTH_SCOPES: z
    .string()
    .trim()
    .default("https://www.googleapis.com/auth/drive"),

  TOKEN_ENCRYPTION_KEY: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, {
      message:
        "TOKEN_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)",
    }),

  ADMIN_API_SECRET: z.string().min(8),
  PUBLIC_MEDIA_BASE_URL: z.string().trim().url(),

  RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().positive().default(30),
  UPLOAD_SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  DRIVE_FOLDER_STRATEGY: z
    .enum(["monthly", "flat", "per_user"])
    .default("monthly"),
  MAIL_PROVIDER: z.enum(["log", "smtp"]).default("log"),
  MAIL_FROM: z
    .string()
    .trim()
    .min(1)
    .default("Branchers Cloud <no-reply@branchers.cloud>"),
  SMTP_HOST: z.string().trim().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  SMTP_USER: z.string().trim().min(1).optional(),
  SMTP_PASS: z.string().min(1).optional(),
  APP_WEB_URL: z.string().trim().url().default("http://localhost:3000"),
  GOOGLE_ALLOWED_CLIENT_IDS: z.string().trim().optional(),
});

export type ValidatedEnv = z.infer<typeof envSchema> & {
  corsOriginList: string[];
};

export function validateEnv(
  rawEnv: Record<string, unknown> = process.env,
): ValidatedEnv {
  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  const data = parsed.data;

  if (
    data.MAIL_PROVIDER === "smtp" &&
    (!data.SMTP_HOST || !data.SMTP_USER || !data.SMTP_PASS)
  ) {
    throw new Error(
      "SMTP_HOST, SMTP_USER, and SMTP_PASS are required when MAIL_PROVIDER is smtp",
    );
  }

  if (data.NODE_ENV === "production" && data.MAIL_PROVIDER !== "smtp") {
    throw new Error("MAIL_PROVIDER must be smtp in production");
  }

  if (data.DATABASE_URL.startsWith("libsql://") && !data.DATABASE_AUTH_TOKEN) {
    throw new Error(
      "DATABASE_AUTH_TOKEN is required when DATABASE_URL starts with libsql://",
    );
  }

  const corsOriginList = data.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (corsOriginList.length === 0) {
    throw new Error("CORS_ORIGINS must contain at least one valid origin");
  }

  return {
    ...data,
    corsOriginList,
  };
}
