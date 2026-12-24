import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);

function generateDevSecret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

const warnedSecrets = new Set<string>();
function warnGenerated(name: string) {
  if (!isTest && !warnedSecrets.has(name)) {
    warnedSecrets.add(name);
    console.warn(
      `[ENV] ${name} is not set — generated ephemeral random secret for ${process.env.NODE_ENV || 'development'} mode.`
    );
  }
}

function resolveSecret(name: string, minLength: number, exactHexBytes?: number): string {
  const raw = process.env[name]?.trim();
  if (raw && raw.length >= minLength) {
    return raw;
  }
  if (isProd) {
    return raw ?? '';
  }
  warnGenerated(name);
  return exactHexBytes
    ? generateDevSecret(exactHexBytes)
    : generateDevSecret(Math.ceil(minLength / 2));
}

const rawEnv = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: process.env.PORT || '4000',
  DATABASE_URL:
    process.env.DATABASE_URL ||
    (isTest
      ? process.env.DATABASE_URL_TEST ||
        'postgresql://pulsecare:pulsecare@localhost:5433/pulsecare_test?schema=public'
      : ''),
  DATABASE_URL_TEST: process.env.DATABASE_URL_TEST || undefined,
  JWT_SECRET: resolveSecret('JWT_SECRET', 32),
  JWT_REFRESH_SECRET: resolveSecret('JWT_REFRESH_SECRET', 32),
  SUPERADMIN_ACCESS_KEY: resolveSecret('SUPERADMIN_ACCESS_KEY', 24),
  CRON_SECRET: resolveSecret('CRON_SECRET', 24),
  TOKEN_ENC_KEY: resolveSecret('TOKEN_ENC_KEY', 32, 32),
  CORS_ORIGINS: process.env.CORS_ORIGINS || 'http://localhost:4000,http://127.0.0.1:4000',
  CLINIC_TIMEZONE: process.env.CLINIC_TIMEZONE || 'Asia/Kolkata',
  DEMO_MODE: process.env.DEMO_MODE ?? (isProd ? 'false' : 'true'),
  LOG_LEVEL: process.env.LOG_LEVEL || (isTest ? 'silent' : 'info'),
  TRUST_PROXY: process.env.TRUST_PROXY ?? (isProd ? '1' : '0'),
  GEMINI_API_KEY: process.env.GEMINI_API_KEY?.trim() || undefined,
  GEMINI_MODEL: process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash',
  SMTP_HOST: process.env.SMTP_HOST?.trim() || undefined,
  SMTP_PORT: process.env.SMTP_PORT || '587',
  SMTP_USER: process.env.SMTP_USER?.trim() || undefined,
  SMTP_PASS: process.env.SMTP_PASS?.trim() || undefined,
  EMAIL_FROM: process.env.EMAIL_FROM?.trim() || 'noreply@pulsecare.example',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
  GOOGLE_REDIRECT_URI: process.env.GOOGLE_REDIRECT_URI?.trim() || undefined,
  SEED_PASSWORD: process.env.SEED_PASSWORD?.trim() || undefined,
  COOKIE_SECURE: process.env.COOKIE_SECURE ?? (isProd ? 'true' : 'false'),
  CLOUD_SCHEDULER_AUDIENCE: process.env.CLOUD_SCHEDULER_AUDIENCE?.trim() || undefined,
};

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  PORT: z.coerce.number().int().min(1).max(65535),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_URL_TEST: z.string().optional(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
  SUPERADMIN_ACCESS_KEY: z.string().min(24, 'SUPERADMIN_ACCESS_KEY must be at least 24 characters'),
  CRON_SECRET: z.string().min(24, 'CRON_SECRET must be at least 24 characters'),
  TOKEN_ENC_KEY: z.string().min(32, 'TOKEN_ENC_KEY must be at least 32 characters'),
  CORS_ORIGINS: z.string().transform((val) =>
    val
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  ),
  CLINIC_TIMEZONE: z
    .string()
    .min(1)
    .refine((tz) => {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'CLINIC_TIMEZONE must be a valid IANA timezone'),
  DEMO_MODE: z.string().transform((v) => v.toLowerCase() === 'true' || v === '1'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().min(1),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  EMAIL_FROM: z.string().email().or(z.string().min(3)),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  GOOGLE_REDIRECT_URI: z.string().url().optional(),
  SEED_PASSWORD: z.string().optional(),
  COOKIE_SECURE: z.string().transform((v) => v.toLowerCase() === 'true' || v === '1'),
  CLOUD_SCHEDULER_AUDIENCE: z.string().optional(),
});

const parsed = EnvSchema.safeParse(rawEnv);

if (!parsed.success) {
  console.error('[ENV] Invalid environment configuration:');
  for (const issue of parsed.error.issues) {
    console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
  }
  if (isProd) {
    process.exit(1);
  }
  throw new Error('Environment validation failed');
}

export const env = parsed.data;
export const isProduction = env.NODE_ENV === 'production';
export const isTestEnv = env.NODE_ENV === 'test';
export const isSmtpConfigured = Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
export const isGoogleCalendarConfigured = Boolean(
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REDIRECT_URI && !env.DEMO_MODE
);

/** Derive a 32-byte key from TOKEN_ENC_KEY (supports 64-char hex or arbitrary passphrase). */
export function getTokenEncryptionKey(): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(env.TOKEN_ENC_KEY)) {
    return Buffer.from(env.TOKEN_ENC_KEY, 'hex');
  }
  return crypto.createHash('sha256').update(env.TOKEN_ENC_KEY).digest();
}
