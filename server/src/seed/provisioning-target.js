import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createDatabaseConfig } from '../config/database.js'
import { assertSafeTestDatabaseUrl, assertConnectedTestDatabase } from '../config/test-database.js'
import { isExactMigrationHistory, readReleaseMigrationNames } from '../db/migration-history.js'

export function provisioningConfig(manifest, environment, { authorized = false } = {}) {
  if (!manifest || manifest.version !== 1 || !['local', 'production-demo', 'test'].includes(manifest.mode)) throw new Error('Invalid provisioning manifest.')
  if (!/^[a-z][a-z0-9_]*$/.test(manifest.schema ?? '') || !manifest.database || !manifest.role || !manifest.host || !Number.isInteger(manifest.port)) throw new Error('Explicit target identity is required.')
  if (environment.PGOPTIONS || environment.PGSERVICE || environment.PGSERVICEFILE || environment.PGHOST || environment.PGDATABASE || environment.PGUSER || environment.PGPORT) throw new Error('Remove PostgreSQL environment overrides before provisioning.')
  const test = manifest.mode === 'test'
  if (test && environment.NODE_ENV !== 'test') throw new Error('Test provisioning requires NODE_ENV=test.')
  const raw = test ? assertSafeTestDatabaseUrl(environment.TEST_DATABASE_URL, environment).connectionString : environment.DATABASE_URL
  let url
  try { url = new URL(raw) } catch { throw new Error('Configure the intended database securely in the environment.') }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.search || url.hash) throw new Error('Connection overrides and fragments are prohibited.')
  if (url.hostname !== manifest.host || Number(url.port || 5432) !== manifest.port || decodeURIComponent(url.pathname.slice(1)) !== manifest.database || decodeURIComponent(url.username) !== manifest.role) throw new Error('Configured target does not match the explicit manifest.')
  if (manifest.mode === 'local' && (environment.NODE_ENV === 'production' || manifest.host !== '127.0.0.1' || manifest.port !== 55459 || manifest.database !== 'postgres' || manifest.role !== 'medreach_dev' || manifest.schema !== 'public')) throw new Error('Local seed remains restricted to the existing local development target.')
  if (manifest.mode === 'production-demo' && (!authorized || environment.NODE_ENV !== 'production' || environment.DATABASE_SSL !== 'true' || manifest.schema !== 'public')) throw new Error('Production demo provisioning requires explicit authorization, production environment and verified TLS.')
  if (test && (!manifest.schema.startsWith('mr_provision_') || manifest.host !== '127.0.0.1')) throw new Error('Isolated test provisioning schema required.')
  return { ...createDatabaseConfig({ ...environment, DATABASE_URL: raw }), connectionTimeoutMillis: 5000, statement_timeout: 30000, options: `-c search_path=${manifest.schema}` }
}

export async function verifyProvisioningTarget(pool, manifest) {
  const identity = (await pool.query(`SELECT current_database() AS db,current_user AS role,current_schema() AS schema,
    inet_server_addr()::text AS address,inet_server_port() AS port,rolsuper,rolcreatedb,rolcreaterole
    FROM pg_roles WHERE rolname=current_user`)).rows[0]
  if (!identity || identity.db !== manifest.database || identity.role !== manifest.role || identity.schema !== manifest.schema || identity.port !== manifest.port || identity.rolsuper || identity.rolcreatedb || identity.rolcreaterole) throw new Error('Connected provisioning identity or privileges are unsafe.')
  if (manifest.mode === 'test') await assertConnectedTestDatabase(pool)
  if (manifest.mode === 'local' && identity.address?.split('/')[0] !== '127.0.0.1') throw new Error('Local provisioning must use loopback.')
  const migrations = (await pool.query('SELECT name FROM pgmigrations ORDER BY id')).rows.map(row => row.name)
  if (!isExactMigrationHistory(migrations, await readReleaseMigrationNames())) throw new Error('Apply and verify all 24 ordered migrations separately before provisioning.')
  return { database: identity.db, role: identity.role, schema: identity.schema, migrations: migrations.length }
}

export async function verifyProvisioningBackup(manifest, { now = Date.now() } = {}) {
  // Isolated disposable test schemas have no development/production records.
  if (manifest.mode === 'test') return
  const backup = manifest.backup
  if (!backup || backup.confirmedTarget !== `${manifest.host}:${manifest.port}/${manifest.database}` || !backup.restoreListVerified || !/^[a-f0-9]{64}$/.test(backup.sha256 ?? '')) throw new Error('Target-bound, restore-list-verified backup confirmation is required for writes.')
  if (!isExactMigrationHistory(backup.migrationNames, await readReleaseMigrationNames())) throw new Error('The provisioning backup must attest to all 24 ordered migrations.')
  const age = now - Date.parse(backup.createdAt)
  if (!Number.isFinite(age) || age < 0 || age > 86400000) throw new Error('Backup confirmation must be less than 24 hours old.')
  const info = await stat(backup.path)
  if (!info.isFile() || info.size <= 0) throw new Error('Readable non-empty backup file required.')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(backup.path)) hash.update(chunk)
  if (hash.digest('hex') !== backup.sha256) throw new Error('Backup fingerprint mismatch.')
}
