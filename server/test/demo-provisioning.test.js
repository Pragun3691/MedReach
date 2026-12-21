import { describe, expect, it } from 'vitest'
import { provisioningConfig, verifyProvisioningBackup, verifyProvisioningTarget } from '../src/seed/provisioning-target.js'
import { validateEvaluationPasswords } from '../src/seed/evaluation-accounts.js'
import { readReleaseMigrationNames } from '../src/db/migration-history.js'

const manifest = { version: 1, mode: 'local', host: '127.0.0.1', port: 55459, database: 'postgres', role: 'medreach_dev', schema: 'public' }
const localFixtureUrl = new URL('postgresql://fixture.invalid')
Object.assign(localFixtureUrl, { hostname: manifest.host, port: String(manifest.port), pathname: '/' + manifest.database, username: manifest.role })
const environment = { NODE_ENV: 'development', DATABASE_URL: localFixtureUrl.href, DATABASE_SSL: 'false' }
describe('explicit demo provisioning guards', () => {
  it('accepts PostgreSQL inet CIDR notation only for the verified local endpoint', async () => {
    const identity = { db: 'postgres', role: 'medreach_dev', schema: 'public', port: 55459, address: '127.0.0.1/32', rolsuper: false, rolcreatedb: false, rolcreaterole: false }
    const names = await readReleaseMigrationNames()
    const pool = { query: async sql => ({ rows: sql.includes('pg_roles') ? [identity] : names.map(name => ({ name })) }) }
    expect((await verifyProvisioningTarget(pool, manifest)).database).toBe('postgres')
    const first = names[0]
    names[0] = 'unexpected_migration'
    await expect(verifyProvisioningTarget(pool, manifest)).rejects.toThrow('24 ordered migrations')
    names[0] = first
    identity.address = '192.0.2.1/32'
    await expect(verifyProvisioningTarget(pool, manifest)).rejects.toThrow('loopback')
  })
  it('permits only the named local endpoint and rejects overrides', () => {
    expect(provisioningConfig(manifest, environment).ssl).toBe(false)
    for (const extra of [{ DATABASE_URL: environment.DATABASE_URL + '?options=bad' }, { PGOPTIONS: '-c search_path=public' }, { NODE_ENV: 'production' }, { DATABASE_URL: 'postgresql://medreach_dev@remote.invalid:55459/postgres' }]) expect(() => provisioningConfig(manifest, { ...environment, ...extra })).toThrow()
  })
  it('requires separate production authorization and TLS; no connection is attempted', () => {
    const target = { ...manifest, mode: 'production-demo', host: 'example.invalid' }
    const env = { ...environment, NODE_ENV: 'production', DATABASE_SSL: 'true', DATABASE_URL: 'postgresql://medreach_dev@example.invalid:55459/postgres' }
    expect(() => provisioningConfig(target, env)).toThrow()
    expect(provisioningConfig(target, env, { authorized: true }).ssl.rejectUnauthorized).toBe(true)
    expect(() => provisioningConfig(target, { ...env, DATABASE_SSL: 'false' }, { authorized: true })).toThrow()
  })
  it('rejects writes without target-bound fresh verified backup evidence', async () => {
    await expect(verifyProvisioningBackup(manifest)).rejects.toThrow()
    await expect(verifyProvisioningBackup({ ...manifest, backup: { confirmedTarget: 'other', restoreListVerified: true, sha256: '0'.repeat(64) } })).rejects.toThrow()
    await expect(verifyProvisioningBackup({ ...manifest, backup: {
      confirmedTarget: '127.0.0.1:55459/postgres', restoreListVerified: true, sha256: '0'.repeat(64),
      migrationNames: (await readReleaseMigrationNames()).slice(0, 23),
    } })).rejects.toThrow('backup must attest to all 24 ordered migrations')
  })
  it('rejects weak, duplicated or extra role password input without echoing it', () => {
    for (const input of [null, {}, { patient: 'short', doctor: 'short', admin: 'short' }, { patient: 'x'.repeat(20), doctor: 'x'.repeat(20), admin: 'x'.repeat(20) }]) expect(() => validateEvaluationPasswords(input)).toThrow()
  })
})
