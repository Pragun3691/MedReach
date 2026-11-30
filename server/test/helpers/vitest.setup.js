import {
  assertSafeTestDatabaseUrl,
  stripRealProviderCredentialsFromEnv,
} from '../../src/config/test-database.js'

stripRealProviderCredentialsFromEnv(process.env)
process.env.MEDICAL_NEWS_SYNC_ENABLED = 'false'

if (process.env.TEST_DATABASE_URL) {
  assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL, process.env)
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  process.env.DATABASE_SSL = 'false'
} else {
  // Never allow integration tests to silently fall back to an inherited DATABASE_URL.
  delete process.env.DATABASE_URL
}
