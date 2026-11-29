import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { runner } from 'node-pg-migrate'
import { describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'

const quiet = { info() {}, warn() {}, error() {}, debug() {} }

describe.skipIf(!process.env.TEST_DATABASE_URL)('ordered migration runner on disposable schemas', () => {
  it.each(['fresh', 'upgrade'])('verifies %s installation with all combined ordered migrations', async mode => {
    const config = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
    const client = new pg.Client({ connectionString: config.connectionString })
    const schema = `mr_runner_${randomUUID().replaceAll('-', '')}`
    let created = false
    try {
      await client.connect()
      await assertConnectedTestDatabase(client)
      await client.query(`CREATE SCHEMA "${schema}"`)
      created = true
      const options = {
        dbClient: client, dir: fileURLToPath(new URL('../migrations', import.meta.url)),
        schema, migrationsSchema: schema, migrationsTable: 'pgmigrations',
        direction: 'up', checkOrder: true, singleTransaction: true,
        noLock: false, logger: quiet,
      }
      if (mode === 'upgrade') {
        expect(await runner({ ...options, count: 19 })).toHaveLength(19)
        await client.query(`INSERT INTO "${schema}".users (full_name,email,password_hash,role) VALUES ('Synthetic migration sentinel','migration@example.test','non-login-fixture','patient')`)
        const patient = (await client.query(`SELECT id FROM "${schema}".users WHERE email='migration@example.test'`)).rows[0].id
        await client.query(`INSERT INTO "${schema}".patient_profiles(user_id) VALUES($1)`, [patient])
        const doctor = (await client.query(`INSERT INTO "${schema}".users(full_name,email,password_hash,role) VALUES('Synthetic migration Doctor','migration-doctor@example.test','non-login-fixture','doctor') RETURNING id`)).rows[0].id
        await client.query(`INSERT INTO "${schema}".doctor_profiles(user_id,qualification) VALUES($1,'Synthetic migration fixture')`, [doctor])
        const block = (await client.query(`INSERT INTO "${schema}".availability_blocks(doctor_id,start_at,end_at,effective_fee) VALUES($1,'2035-01-01T10:00:00Z','2035-01-01T10:30:00Z',0) RETURNING id`, [doctor])).rows[0].id
        const slot = (await client.query(`INSERT INTO "${schema}".slots(availability_block_id,start_at,end_at) VALUES($1,'2035-01-01T10:00:00Z','2035-01-01T10:30:00Z') RETURNING id`, [block])).rows[0].id
        const appointment = (await client.query(`INSERT INTO "${schema}".appointments(patient_id,slot_id,fee_snapshot) VALUES($1,$2,0) RETURNING id`, [patient,slot])).rows[0].id
        await client.query(`INSERT INTO "${schema}".consultations(appointment_id,notes) VALUES($1,'Synthetic relationship preservation fixture')`, [appointment])
        const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename<>'pgmigrations' ORDER BY tablename", [schema])).rows
        const fingerprint = async table => (await client.query(`SELECT count(*)::int AS count,md5(string_agg(row_to_json(x)::text,E'\\n' ORDER BY row_to_json(x)::text)) AS hash FROM "${schema}"."${table}" x`)).rows[0]
        const legacy = new Map()
        for (const { tablename } of tables) legacy.set(tablename, await fingerprint(tablename))
        const before = (await client.query(`SELECT * FROM "${schema}".pgmigrations ORDER BY id`)).rows
        expect(await runner(options)).toHaveLength(3)
        expect((await client.query(`SELECT * FROM "${schema}".pgmigrations ORDER BY id LIMIT 19`)).rows).toEqual(before)
        expect((await client.query(`SELECT full_name FROM "${schema}".users WHERE email='migration@example.test'`)).rows[0].full_name).toBe('Synthetic migration sentinel')
        for (const [table, expected] of legacy) expect(await fingerprint(table), table).toEqual(expected)
      } else {
        expect(await runner(options)).toHaveLength(22)
      }
      expect((await client.query(`SELECT count(*)::int AS count FROM "${schema}".pgmigrations`)).rows[0].count).toBe(22)
      expect((await client.query('SELECT to_regclass($1) AS table', [`${schema}.medicines`])).rows[0].table).toBeTruthy()
      expect((await client.query('SELECT to_regclass($1) AS table', [`${schema}.article_cover_objects`])).rows[0].table).toBeTruthy()
      expect(await runner(options)).toHaveLength(0)
    } finally {
      if (created) {
        await assertConnectedTestDatabase(client)
        await client.query('SET search_path TO public')
        await client.query(`DROP SCHEMA "${schema}" CASCADE`)
      }
      await client.end()
    }
  }, 30000)
})
