import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl, stripRealProviderCredentialsFromEnv } from '../../src/config/test-database.js'

export function configureAcceptanceDatabase(environment) {
  const target = assertSafeTestDatabaseUrl(environment.TEST_DATABASE_URL, environment)
  if ((environment.DATABASE_SSL && environment.DATABASE_SSL !== 'false') || environment.DATABASE_SSL_CA) {
    throw new Error('Remove inherited database TLS configuration before local acceptance.')
  }
  stripRealProviderCredentialsFromEnv(environment)
  environment.MEDICAL_NEWS_SYNC_ENABLED = 'false'
  environment.DATABASE_URL = target.connectionString
  environment.DATABASE_SSL = 'false'
  return target
}

// pg.Pool.query uses callback checkout. Transactions and migrations use the
// promise form. Check the exact client on every checkout, including reuse and
// cleanup after failed setup, before either caller can issue any statements.
export function guardTestPool(pool, environment = process.env) {
  const connect = pool.connect.bind(pool)
  async function checkout() {
    assertSafeTestDatabaseUrl(environment.TEST_DATABASE_URL, environment)
    assertSafeTestDatabaseUrl(pool.options.connectionString, environment)
    const client = await connect()
    try {
      await assertConnectedTestDatabase(client, environment)
      return client
    } catch (error) {
      client.release(true)
      throw error
    }
  }
  pool.connect = function guardedConnect(callback) {
    if (!callback) return checkout()
    checkout().then(client => callback(null, client, client.release), error => callback(error))
  }
  return pool
}

export async function cleanupBrowserDatabase(pool, closePool, schema, environment = process.env) {
  try {
    if (schema === undefined) return
    if (!/^mr_provision_browser_[a-f0-9]{32}$/.test(schema)) {
      throw new Error('Refusing to drop a schema outside browser acceptance.')
    }
    const client = await pool.connect()
    try {
      await assertConnectedTestDatabase(client, environment)
      await client.query(`DROP SCHEMA "${schema}" CASCADE`)
    } finally {
      client.release()
    }
  } finally {
    await closePool()
  }
}
