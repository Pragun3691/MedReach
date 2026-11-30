import { z } from 'zod'
import { createDatabaseConfig } from './database.js'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1).optional(),
  TEST_DATABASE_URL: z.string().min(1).optional(),
  DATABASE_SSL: z.enum(['true', 'false']).default('false'),
  DATABASE_SSL_CA: z.string().min(1).optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  JAAS_APP_ID: z.string().optional(),
  JAAS_API_KEY_ID: z.string().optional(),
  JAAS_PRIVATE_KEY_BASE64: z.string().optional(),
  JAAS_TOKEN_TTL_SECONDS: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  APP_BASE_URL: z.string().url().optional(),
  EMAIL_PROVIDER: z.enum(['gmail', 'brevo', 'disabled']).optional(),
  GMAIL_CLIENT_ID: z.string().min(1).optional(),
  GMAIL_CLIENT_SECRET: z.string().min(1).optional(),
  GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
  GMAIL_SENDER_EMAIL: z.string().email().optional(),
  GMAIL_SENDER_NAME: z.string().min(1).optional(),
  BREVO_API_KEY: z.string().min(1).optional(),
  BREVO_SENDER_EMAIL: z.string().email().optional(),
  BREVO_SENDER_NAME: z.string().min(1).optional(),
  REQUIRE_VERIFIED_EMAIL: z.enum(['true', 'false']).default('false'),
  REQUIRE_VERIFIED_MOBILE: z.enum(['true', 'false']).default('false'),
  OTP_HMAC_SECRET: z.string().min(32).optional(),
  PAYMENT_PROVIDER: z.enum(['razorpay']).default('razorpay'),
  PAYMENT_ENFORCEMENT: z.enum(['auto', 'required', 'disabled']).default('auto'),
  RAZORPAY_KEY_ID: z.string().min(1).optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
  ARTICLE_COVER_STORAGE_DRIVER: z.enum(['postgres', 'local', 'memory']).optional(),
  ARTICLE_COVER_MAX_STORAGE_BYTES: z.coerce.number().int().min(2097152).max(1073741824).default(67108864),
  ARTICLE_COVER_LOCAL_DIR: z.string().min(1).optional(),
  MEDICAL_NEWS_SYNC_ENABLED: z.enum(['true', 'false']).default('false'),
  MEDICAL_NEWS_SYNC_INTERVAL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(1_800_000),
})

export function parseEnvironment(values) {
  const result = envSchema.safeParse(values)
  if (!result.success) {
    const fields = result.error.issues.map(issue => issue.path.join('.')).join(', ')
    throw new Error(`Invalid server environment fields: ${fields}`)
  }
  if (result.data.DATABASE_URL) createDatabaseConfig(result.data)
  return Object.freeze(result.data)
}

export const env = parseEnvironment(process.env)
