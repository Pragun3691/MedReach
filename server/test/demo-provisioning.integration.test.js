import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { runner } from 'node-pg-migrate'
import { expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { provisionDemo } from '../src/seed/coordinated-demo.js'
import { provisionEvaluationAccounts } from '../src/seed/evaluation-accounts.js'
import { verifyPassword } from '../src/security/password.js'

it.skipIf(!process.env.TEST_DATABASE_URL)('provisions all modules and only dedicated interactive accounts idempotently on an isolated local schema', async () => {
  const target = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
  const url = new URL(target.connectionString)
  const schema = `mr_provision_${randomUUID().replaceAll('-', '')}`
  const manifest = { version: 1, mode: 'test', host: url.hostname, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)), role: decodeURIComponent(url.username), schema }
  const environment = { NODE_ENV: 'test', TEST_DATABASE_URL: target.connectionString, DATABASE_SSL: 'false' }
  const admin = new pg.Client({ connectionString: target.connectionString })
  let pool, created = false
  try {
    await admin.connect(); await assertConnectedTestDatabase(admin)
    const role = (await admin.query('SELECT rolsuper,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user')).rows[0]
    expect(role).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false })
    await admin.query(`CREATE SCHEMA "${schema}"`); created = true
    await runner({ dbClient: admin, dir: fileURLToPath(new URL('../migrations', import.meta.url)), schema, migrationsSchema: schema, migrationsTable: 'pgmigrations', direction: 'up', checkOrder: true, singleTransaction: true, useGlob: false, logger: { info() {}, warn() {}, error() {}, debug() {} } })
    pool = new pg.Pool({ connectionString: target.connectionString, options: `-c search_path=${schema}` })
    expect((await provisionDemo(pool, manifest, environment)).dryRun).toBe(true)
    expect((await pool.query('SELECT count(*)::int AS count FROM users')).rows[0].count).toBe(0)
    const first = await provisionDemo(pool, manifest, environment, { dryRun: false })
    expect(first.marketplace.inserted).toBe(13)
    expect(first.clinical.approvedDoctorsCreated).toBe(14)
    expect(first.orders.simulatedOrdersCreated).toBe(2)
    expect((await pool.query("SELECT count(*)::int AS count FROM health_articles WHERE status='published'")).rows[0].count).toBe(10)
    expect((await pool.query('SELECT count(*)::int AS count FROM article_cover_objects')).rows[0].count).toBe(10)
    expect((await pool.query('SELECT count(*)::int AS count FROM medicine_payments')).rows[0].count).toBe(0)
    expect((await pool.query('SELECT count(*)::int AS count FROM booking_payments')).rows[0].count).toBe(0)
    const second = await provisionDemo(pool, manifest, environment, { dryRun: false })
    expect(second.marketplace.inserted).toBe(0); expect(second.clinical.appointmentsCreated).toBe(0); expect(second.orders.simulatedOrdersCreated).toBe(0)
    const passwords = Object.fromEntries(['patient', 'doctor', 'admin'].map(role => [role, randomUUID()]))
    const evaluation = await provisionEvaluationAccounts(pool, manifest, environment, passwords)
    expect(evaluation.accounts.map(account => account.action)).toEqual(['created', 'created', 'created'])
    const before = (await pool.query("SELECT role,password_hash FROM users WHERE email LIKE 'evaluation.%@medreach.example.test' ORDER BY role")).rows
    for (const account of before) expect(await verifyPassword(account.password_hash, passwords[account.role])).toBe(true)
    const repeat = await provisionEvaluationAccounts(pool, manifest, environment, Object.fromEntries(['patient', 'doctor', 'admin'].map(role => [role, randomUUID()])))
    expect(repeat.accounts.every(account => account.action.startsWith('preserved'))).toBe(true)
    expect((await pool.query("SELECT role,password_hash FROM users WHERE email LIKE 'evaluation.%@medreach.example.test' ORDER BY role")).rows).toEqual(before)
    expect((await provisionDemo(pool, manifest, environment, { dryRun: false })).clinical.approvedDoctorsCreated).toBe(0)
    await expect(provisionDemo(pool, { ...manifest, role: 'wrong' }, environment)).rejects.toThrow()
  } finally {
    await pool?.end()
    if (created) { await assertConnectedTestDatabase(admin); await admin.query('SET search_path TO public'); await admin.query(`DROP SCHEMA "${schema}" CASCADE`) }
    await admin.end()
  }
}, 60000)
