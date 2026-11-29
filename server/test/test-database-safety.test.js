import { describe, expect, it, vi } from 'vitest'
import {
  assertConnectedTestDatabase,
  assertSafeTestDatabaseUrl,
  REAL_PROVIDER_ENV_KEYS,
  stripRealProviderCredentialsFromEnv,
} from '../src/config/test-database.js'

describe('Test database safety guards', () => {
  it('rejects missing TEST_DATABASE_URL and never falls back to DATABASE_URL', () => {
    expect(() => assertSafeTestDatabaseUrl('', { DATABASE_URL: 'postgresql://medreach_dev@127.0.0.1:55459/postgres' }))
      .toThrow(/TEST_DATABASE_URL is required/i)
    expect(() => assertSafeTestDatabaseUrl(undefined, { DATABASE_URL: 'postgresql://medreach_dev@127.0.0.1:55459/medreach_test' }))
      .toThrow(/silent fallback to DATABASE_URL is prohibited/i)
  })

  it('rejects development database, remote hosts, Neon URLs, and production mode', () => {
    expect(() => assertSafeTestDatabaseUrl('postgresql://medreach_dev@127.0.0.1:55459/postgres'))
      .toThrow(/Refusing database "postgres"/i)
    expect(() => assertSafeTestDatabaseUrl('postgresql://medreach_dev@localhost:5432/medreach'))
      .toThrow(/Refusing database "medreach"/i)
    expect(() => assertSafeTestDatabaseUrl('postgresql://user:pass@ep-cool-host.us-east-2.aws.neon.tech/medreach_test'))
      .toThrow(/Refusing non-loopback or remote host/i)
    expect(() => assertSafeTestDatabaseUrl('postgresql://medreach_tester@127.0.0.1:55459/medreach_test', { NODE_ENV: 'production' }))
      .toThrow(/NODE_ENV=production/i)
  })

  it('accepts valid local loopback medreach_test URLs', () => {
    const verified = assertSafeTestDatabaseUrl('postgresql://medreach_tester@127.0.0.1:55459/medreach_test')
    expect(verified).toEqual({
      connectionString: 'postgresql://medreach_tester@127.0.0.1:55459/medreach_test',
      host: '127.0.0.1',
      databaseName: 'medreach_test',
    })
  })

  it('validates the actual connected database name and server address via SQL', async () => {
    const devPool = {
      query: vi.fn().mockResolvedValue({ rows: [{ db: 'postgres', addr: '127.0.0.1/32' }] }),
    }
    await expect(assertConnectedTestDatabase(devPool)).rejects.toThrow(/connected database "postgres"/i)

    const remotePool = {
      query: vi.fn().mockResolvedValue({ rows: [{ db: 'medreach_test', addr: '34.120.10.5/32' }] }),
    }
    await expect(assertConnectedTestDatabase(remotePool)).rejects.toThrow(/non-loopback PostgreSQL server/i)

    const safePool = {
      query: vi.fn().mockResolvedValue({ rows: [{ db: 'medreach_test', addr: '127.0.0.1/32' }] }),
    }
    await expect(assertConnectedTestDatabase(safePool)).resolves.toEqual({
      databaseName: 'medreach_test',
      serverAddr: '127.0.0.1',
    })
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
