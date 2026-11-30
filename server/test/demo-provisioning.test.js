import { describe, expect, it } from 'vitest'
import { provisioningConfig, verifyProvisioningBackup } from '../src/seed/provisioning-target.js'
import { validateEvaluationPasswords } from '../src/seed/evaluation-accounts.js'

const manifest = { version: 1, mode: 'local', host: '127.0.0.1', port: 55459, database: 'postgres', role: 'medreach_dev', schema: 'public' }
const environment = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://medreach_dev@127.0.0.1:55459/postgres', DATABASE_SSL: 'false' }
describe('explicit demo provisioning guards', () => {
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
  })
  it('rejects weak, duplicated or extra role password input without echoing it', () => {
    for (const input of [null, {}, { patient: 'short', doctor: 'short', admin: 'short' }, { patient: 'x'.repeat(20), doctor: 'x'.repeat(20), admin: 'x'.repeat(20) }]) expect(() => validateEvaluationPasswords(input)).toThrow()
  })
})
