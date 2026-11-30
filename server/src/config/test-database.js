import { DatabaseConfigurationError } from './database.js'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1'])
const ALLOWED_TEST_DB_PATTERN = /^medreach_test(?:_[a-z0-9_]+)?$/i

export const REAL_PROVIDER_ENV_KEYS = Object.freeze([
  'GMAIL_CLIENT_ID',
  'GMAIL_CLIENT_SECRET',
  'GMAIL_REFRESH_TOKEN',
  'GMAIL_SENDER_EMAIL',
  'BREVO_API_KEY',
  'BREVO_SENDER_EMAIL',
  'GOOGLE_CLIENT_ID',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'JAAS_APP_ID',
  'JAAS_API_KEY_ID',
  'JAAS_PRIVATE_KEY_BASE64',
  'OTP_HMAC_SECRET',
])

export function assertSafeTestDatabaseUrl(rawUrl, environment = process.env) {
  if (environment?.NODE_ENV === 'production') {
    throw new DatabaseConfigurationError('Automated tests are prohibited when NODE_ENV=production')
  }

  const candidate = typeof rawUrl === 'string' ? rawUrl.trim() : ''
  if (!candidate) {
    throw new DatabaseConfigurationError(
      'TEST_DATABASE_URL is required for database-backed tests; silent fallback to DATABASE_URL is prohibited.',
    )
  }

  let parsed
  try {
    parsed = new URL(candidate)
  } catch {
    throw new DatabaseConfigurationError('TEST_DATABASE_URL must be a valid PostgreSQL URL')
  }

  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) {
    throw new DatabaseConfigurationError('TEST_DATABASE_URL must use postgres:// or postgresql://')
  }

  const hostname = parsed.hostname.toLowerCase()
  if (!LOOPBACK_HOSTS.has(hostname) || hostname.includes('neon.tech')) {
    throw new DatabaseConfigurationError(
      `Refusing non-loopback or remote host "${hostname}" for TEST_DATABASE_URL; only local loopback test databases are permitted.`,
    )
  }

  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''))
  if (!databaseName || !ALLOWED_TEST_DB_PATTERN.test(databaseName)) {
    throw new DatabaseConfigurationError(
      `Refusing database "${databaseName || '(empty)'}" for TEST_DATABASE_URL; only dedicated test databases (medreach_test*) are permitted.`,
    )
  }

  return {
    connectionString: candidate,
    host: hostname,
    databaseName,
  }
}

export async function assertConnectedTestDatabase(poolOrClient, environment = process.env) {
  if (environment?.NODE_ENV === 'production') {
    throw new DatabaseConfigurationError('Refusing destructive test database operation in NODE_ENV=production')
  }

  if (!poolOrClient || typeof poolOrClient.query !== 'function') {
    throw new DatabaseConfigurationError('A valid PostgreSQL pool or client is required for test database verification')
  }

  const result = await poolOrClient.query(
    'SELECT current_database() AS db, inet_server_addr()::text AS addr',
  )
  const row = result?.rows?.[0]
  const dbName = typeof row?.db === 'string' ? row.db.trim() : ''
  const serverAddr = typeof row?.addr === 'string' ? row.addr.split('/')[0].trim() : null

  if (!dbName || !ALLOWED_TEST_DB_PATTERN.test(dbName)) {
    throw new DatabaseConfigurationError(
      `Refusing destructive test operation on connected database "${dbName || '(unknown)'}"; expected medreach_test*.`,
    )
  }

  if (serverAddr && serverAddr !== '::1' && !serverAddr.startsWith('127.')) {
    throw new DatabaseConfigurationError(
      `Refusing destructive test operation on non-loopback PostgreSQL server (${serverAddr}).`,
    )
  }

  return {
    databaseName: dbName,
    serverAddr,
  }
}

export function stripRealProviderCredentialsFromEnv(envTarget = process.env) {
  if (!envTarget || typeof envTarget !== 'object') return
  for (const key of REAL_PROVIDER_ENV_KEYS) {
    delete envTarget[key]
  }
  envTarget.EMAIL_PROVIDER = 'disabled'
}
