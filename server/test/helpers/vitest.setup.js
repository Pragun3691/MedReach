import { vi } from 'vitest'
import {
  assertSafeTestDatabaseUrl,
  stripRealProviderCredentialsFromEnv,
} from '../../src/config/test-database.js'

// Keep the real driver and wire the same check into every pool, including
// secondary schema pools and the application's session store in HTTP tests.
vi.mock('pg', async importOriginal => {
  const driver = await importOriginal()
  const { guardTestPool } = await import('./guard-test-pool.js')
  class TestPool extends driver.default.Pool {
    constructor(options) {
      super(options)
      guardTestPool(this)
    }
  }
  return { ...driver, Pool: TestPool, default: { ...driver.default, Pool: TestPool } }
})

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
