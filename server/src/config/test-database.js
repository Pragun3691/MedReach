import { DatabaseConfigurationError } from './database.js'

// The approved disposable instance is independent of the supplied credentials.
const TARGET = Object.freeze({
  host: '127.0.0.1',
  port: 55459,
  database: 'medreach_test',
  role: 'medreach_tester',
})
const CONNECTION_OVERRIDES = [
  'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGDATABASE', 'PGUSER', 'PGOPTIONS',
  'PGSERVICE', 'PGSERVICEFILE', 'PGREPLICATION', 'NODE_PG_FORCE_NATIVE',
]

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

  if (CONNECTION_OVERRIDES.some(key => environment[key])) {
    throw new DatabaseConfigurationError('Remove inherited PostgreSQL connection overrides before testing.')
  }
  // Reject driver-specific query options, fragments and URL normalization tricks.
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)
      || parsed.hostname !== TARGET.host || parsed.port !== String(TARGET.port)
      || parsed.username !== TARGET.role || parsed.pathname !== '/' + TARGET.database
      || /[?#\s\\]/.test(candidate) || candidate !== parsed.href) {
    throw new DatabaseConfigurationError('TEST_DATABASE_URL does not match the approved disposable test target.')
  }
  return { connectionString: candidate, host: TARGET.host, databaseName: TARGET.database }
}

// Every inherited or assumable chain starts with a direct grant. No other role
// is approved for this dedicated login, including predefined PostgreSQL roles.
const IDENTITY_SQL = `
  SELECT pg_catalog.current_database() AS db,
         current_user AS effective_role, session_user AS login_role,
         pg_catalog.host(pg_catalog.inet_server_addr()) AS addr,
         pg_catalog.inet_server_port() AS port,
         r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication, r.rolbypassrls,
         EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
                 WHERE m.member = r.oid) AS has_membership
    FROM pg_catalog.pg_roles r
   WHERE r.rolname = session_user`

export async function assertConnectedTestDatabase(poolOrClient, environment = process.env) {
  assertSafeTestDatabaseUrl(environment.TEST_DATABASE_URL, environment)

  if (!poolOrClient || typeof poolOrClient.query !== 'function') {
    throw new DatabaseConfigurationError('A valid PostgreSQL pool or client is required for test database verification')
  }

  let result
  try {
    result = await poolOrClient.query(IDENTITY_SQL)
  } catch {
    throw new DatabaseConfigurationError('Unable to verify PostgreSQL test identity and privileges.')
  }
  const row = Array.isArray(result?.rows) && result.rows.length === 1 && result.rows[0]
  if (!row || row.db !== TARGET.database || row.addr !== TARGET.host || row.port !== TARGET.port
      || row.effective_role !== TARGET.role || row.login_role !== TARGET.role
      || row.rolsuper !== false || row.rolcreatedb !== false || row.rolcreaterole !== false
      || row.rolreplication !== false || row.rolbypassrls !== false || row.has_membership !== false) {
    throw new DatabaseConfigurationError('Refusing unverified or unsafe PostgreSQL test identity or privileges.')
  }
  return { databaseName: row.db, serverAddr: row.addr }
}

export function stripRealProviderCredentialsFromEnv(envTarget = process.env) {
  if (!envTarget || typeof envTarget !== 'object') return
  for (const key of REAL_PROVIDER_ENV_KEYS) {
    delete envTarget[key]
  }
  envTarget.EMAIL_PROVIDER = 'disabled'
}
