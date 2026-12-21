import { describe, expect, it, vi } from 'vitest'
import pg from 'pg'
import {
  assertConnectedTestDatabase,
  assertSafeTestDatabaseUrl,
  REAL_PROVIDER_ENV_KEYS,
  stripRealProviderCredentialsFromEnv,
} from '../src/config/test-database.js'
import { cleanupBrowserDatabase, configureAcceptanceDatabase, guardTestPool } from './helpers/guard-test-pool.js'

const role = 'medreach_tester'
const host = '127.0.0.1'
const database = 'medreach_test'
const port = 55459
const target = ['postgresql:', '', role + '@' + host + ':' + port, database].join('/')
const environment = { NODE_ENV: 'test', TEST_DATABASE_URL: target }
const identity = {
  db: database, addr: host, port, effective_role: role, login_role: role,
  rolsuper: false, rolcreatedb: false, rolcreaterole: false,
  rolreplication: false, rolbypassrls: false, has_membership: false,
}

function mockClient(row = identity) {
  return { query: vi.fn().mockResolvedValue({ rows: [row] }), release: vi.fn() }
}

describe('Browser acceptance database cleanup', () => {
  const schema = 'mr_provision_browser_' + 'a'.repeat(32)
  const drop = `DROP SCHEMA "${schema}" CASCADE`

  function mockCleanup(client = mockClient()) {
    const pool = { connect: vi.fn().mockResolvedValue(client) }
    const closePool = vi.fn().mockResolvedValue(undefined)
    return { client, pool, closePool, run: () => cleanupBrowserDatabase(pool, closePool, schema, environment) }
  }

  it('verifies and drops the browser schema on the same client before releasing and closing', async () => {
    const { client, pool, closePool, run } = mockCleanup()
    await run()
    expect(pool.connect).toHaveBeenCalledOnce()
    expect(client.query).toHaveBeenNthCalledWith(1, expect.stringContaining('pg_catalog.pg_roles'))
    expect(client.query).toHaveBeenNthCalledWith(2, drop)
    expect(client.release).toHaveBeenCalledBefore(closePool)
    expect(closePool).toHaveBeenCalledOnce()
  })

  it('releases and closes without issuing a DROP when identity verification fails', async () => {
    const { client, closePool, run } = mockCleanup(mockClient({ ...identity, db: 'postgres' }))
    await expect(run()).rejects.toThrow(/unsafe/)
    expect(client.query).toHaveBeenCalledOnce()
    expect(client.query).not.toHaveBeenCalledWith(drop)
    expect(client.release).toHaveBeenCalledBefore(closePool)
    expect(closePool).toHaveBeenCalledOnce()
  })

  it('releases and closes when the verified DROP fails', async () => {
    const { client, closePool, run } = mockCleanup()
    const failure = new Error('mock schema cleanup failure')
    client.query.mockResolvedValueOnce({ rows: [identity] }).mockRejectedValueOnce(failure)
    await expect(run()).rejects.toBe(failure)
    expect(client.query).toHaveBeenNthCalledWith(2, drop)
    expect(client.release).toHaveBeenCalledBefore(closePool)
    expect(closePool).toHaveBeenCalledOnce()
  })

  it('attempts to close when guarded checkout fails', async () => {
    const { client, pool, closePool, run } = mockCleanup()
    const failure = new Error('mock guarded checkout failure')
    pool.connect.mockRejectedValueOnce(failure)
    await expect(run()).rejects.toBe(failure)
    expect(client.query).not.toHaveBeenCalled()
    expect(closePool).toHaveBeenCalledOnce()
  })

  it('closes without checking out a client if setup created no schema', async () => {
    const { pool, closePool } = mockCleanup()
    await cleanupBrowserDatabase(pool, closePool, undefined, environment)
    expect(pool.connect).not.toHaveBeenCalled()
    expect(closePool).toHaveBeenCalledOnce()
  })
})

describe('Test database safety guards', () => {
  it('removes inherited application access when no test target is supplied', () => {
    if (!process.env.TEST_DATABASE_URL) expect(process.env.DATABASE_URL).toBeUndefined()
    for (const key of REAL_PROVIDER_ENV_KEYS) expect(process.env[key]).toBeUndefined()
    expect(process.env.EMAIL_PROVIDER).toBe('disabled')
    expect(process.env.MEDICAL_NEWS_SYNC_ENABLED).toBe('false')
  })

  it('accepts only the approved explicit test target', () => {
    expect(assertSafeTestDatabaseUrl(target, environment)).toEqual({
      connectionString: target, host, databaseName: database,
    })
  })

  it.each([
    ['empty', ''], ['missing', undefined], ['malformed', 'invalid'],
    ['wrong protocol', target.replace('postgresql', 'http')],
    ['development', target.replace('/' + database, '/postgres')],
    ['suffix', target + '_other'],
    ['remote', target.replace(host, 'example.neon.tech')],
    ['hostname', target.replace(host, 'localhost')],
    ['another loopback', target.replace(host, '127.0.0.2')],
    ['unspecified port', target.replace(':' + port, '')],
    ['other port', target.replace(String(port), '5432')],
    ['development role', target.replace(role, 'medreach_dev')],
    ['omitted role', target.replace(role + '@', '')],
    ['query override', target + '?host=example.invalid'],
    ['driver options', target + '?options=override'],
    ['fragment', target + '#ignored'],
    ['noncanonical path', target.replace('/' + database, '/other/../' + database)],
  ])('rejects %s without falling back to DATABASE_URL', (_, url) => {
    expect(() => assertSafeTestDatabaseUrl(url, { DATABASE_URL: target })).toThrow(/TEST_DATABASE_URL/)
  })

  it.each(['PGOPTIONS', 'PGHOST', 'PGHOSTADDR', 'PGDATABASE', 'PGPORT', 'PGUSER', 'PGSERVICE', 'PGSERVICEFILE'])(
    'rejects inherited %s', key => {
      expect(() => assertSafeTestDatabaseUrl(target, { [key]: 'override' })).toThrow(/overrides/)
    },
  )

  it('refuses production or absent test configuration before any query', async () => {
    const client = mockClient()
    await expect(assertConnectedTestDatabase(client, { ...environment, NODE_ENV: 'production' })).rejects.toThrow(/production/)
    await expect(assertConnectedTestDatabase(client, { DATABASE_URL: target })).rejects.toThrow(/required/)
    expect(client.query).not.toHaveBeenCalled()
  })

  it('requires the server identity and membership catalog in a single read-only statement', async () => {
    const client = mockClient()
    await expect(assertConnectedTestDatabase(client, environment)).resolves.toEqual({ databaseName: database, serverAddr: host })
    expect(client.query).toHaveBeenCalledTimes(1)
    const [sql] = client.query.mock.calls[0]
    expect(sql.trim()).toMatch(/^SELECT /)
    for (const field of ['current_database()', 'current_user', 'session_user', 'inet_server_addr()',
      'inet_server_port()', 'pg_catalog.pg_roles', 'pg_catalog.pg_auth_members', 'm.member = r.oid',
      'rolsuper', 'rolcreatedb', 'rolcreaterole', 'rolreplication', 'rolbypassrls']) {
      expect(sql).toContain(field)
    }
  })

  it.each([
    ['db', 'postgres'], ['db', database + '_other'], ['addr', null], ['addr', '127.invalid'],
    ['addr', '192.0.2.1'], ['addr', '::1'], ['port', 5432], ['port', String(port)],
    ['effective_role', 'medreach_dev'], ['login_role', 'medreach_dev'],
    ['rolsuper', true], ['rolcreatedb', true], ['rolcreaterole', true],
    ['rolreplication', true], ['rolbypassrls', true], ['has_membership', true],
    ['has_membership', null], ['rolsuper', 'false'],
  ])('rejects unsafe connected %s (%s)', async (field, value) => {
    await expect(assertConnectedTestDatabase(mockClient({ ...identity, [field]: value }), environment))
      .rejects.toThrow(/unsafe/)
  })

  it.each(Object.keys(identity))('fails closed without %s', async field => {
    const row = { ...identity }
    delete row[field]
    await expect(assertConnectedTestDatabase(mockClient(row), environment)).rejects.toThrow(/unverified/)
  })

  it('rejects unavailable, malformed or ambiguous evidence without exposing driver details', async () => {
    for (const result of [null, {}, { rows: [] }, { rows: [identity, identity] }]) {
      await expect(assertConnectedTestDatabase({ query: async () => result }, environment)).rejects.toThrow(/unverified/)
    }
    const failed = { query: vi.fn().mockRejectedValue(new Error('private driver details')) }
    await expect(assertConnectedTestDatabase(failed, environment)).rejects.toThrow(/^Unable to verify PostgreSQL test identity and privileges\.$/)
  })

  it('rejects a different pool target before checkout', async () => {
    const connect = vi.fn()
    const pool = guardTestPool({ options: { connectionString: target + '_other' }, connect }, environment)
    await expect(pool.connect()).rejects.toThrow(/approved/)
    expect(connect).not.toHaveBeenCalled()
  })

  it('requires an explicit acceptance target before mapping the runtime database', () => {
    expect(() => configureAcceptanceDatabase({ DATABASE_URL: target })).toThrow(/required/)
    expect(() => configureAcceptanceDatabase({ ...environment, NODE_ENV: 'production' })).toThrow(/production/)
    const env = { ...environment, DATABASE_URL: 'ignored', GOOGLE_CLIENT_ID: 'mock' }
    configureAcceptanceDatabase(env)
    expect(env.DATABASE_URL === target).toBe(true)
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined()
    expect(env.MEDICAL_NEWS_SYNC_ENABLED).toBe('false')
  })

  it('delivers only a verified client and its release callback', async () => {
    const client = mockClient()
    const pool = guardTestPool({ options: { connectionString: target }, connect: async () => client }, environment)
    const result = await new Promise(resolve => pool.connect((error, lease, release) => resolve({ error, lease, release })))
    expect(result.error).toBeNull()
    expect(result.lease).toBe(client)
    expect(client.query).toHaveBeenCalledOnce()
    result.release()
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('checks each leased client again and destroys a rejected lease', async () => {
    const client = mockClient()
    const pool = guardTestPool({ options: { connectionString: target }, connect: async () => client }, environment)
    expect(await pool.connect()).toBe(client)
    client.release()
    client.query.mockResolvedValueOnce({ rows: [{ ...identity, rolcreatedb: true }] })
    await expect(pool.connect()).rejects.toThrow(/unsafe/)
    expect(client.release).toHaveBeenLastCalledWith(true)
    expect(client.query).toHaveBeenCalledTimes(2)
  })

  it('does not deliver an unsafe client to callback-based cleanup', async () => {
    const client = mockClient({ ...identity, has_membership: true })
    const pool = guardTestPool({ options: { connectionString: target }, connect: async () => client }, environment)
    const result = await new Promise(resolve => pool.connect((error, lease) => resolve({ error, lease })))
    expect(result.error).toBeInstanceOf(Error)
    expect(result.lease).toBeUndefined()
    expect(client.release).toHaveBeenCalledWith(true)
    expect(client.query).toHaveBeenCalledTimes(1)
  })

  it('applies the Vitest guard to pg.Pool.query, even on secondary pools', async () => {
    // Stub the driver checkout itself. No client, network socket or database is used.
    const driver = await vi.importActual('pg')
    const client = mockClient({ ...identity, login_role: 'wrong' })
    const checkout = vi.spyOn(driver.default.Pool.prototype, 'connect').mockResolvedValue(client)
    vi.stubEnv('TEST_DATABASE_URL', target)
    try {
      const pool = new pg.Pool({ connectionString: target, options: '-c search_path=isolated' })
      await expect(pool.query('SELECT 42')).rejects.toThrow(/unsafe/)
      expect(checkout).toHaveBeenCalledOnce()
      expect(client.query).not.toHaveBeenCalledWith('SELECT 42')
      expect(client.release).toHaveBeenCalledWith(true)
      await pool.end()
    } finally {
      checkout.mockRestore()
      vi.unstubAllEnvs()
    }
  })

  it('strips real external provider credentials from test environments', () => {
    const envCopy = {
      EMAIL_PROVIDER: 'gmail',
      GMAIL_REFRESH_TOKEN: 'secret-token',
      RAZORPAY_KEY_SECRET: 'rzp-secret',
      GOOGLE_CLIENT_ID: 'google-client',
    }
    stripRealProviderCredentialsFromEnv(envCopy)
    expect(envCopy.EMAIL_PROVIDER).toBe('disabled')
    for (const key of REAL_PROVIDER_ENV_KEYS) {
      expect(envCopy[key]).toBeUndefined()
    }
  })
})
