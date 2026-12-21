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
        expect(await runner({ ...options, count: 23 })).toHaveLength(23)
        await client.query(`INSERT INTO "${schema}".users (full_name,email,password_hash,role) VALUES ('Synthetic migration sentinel','migration@example.test','non-login-fixture','patient')`)
        const patient = (await client.query(`SELECT id FROM "${schema}".users WHERE email='migration@example.test'`)).rows[0].id
        await client.query(`INSERT INTO "${schema}".patient_profiles(user_id) VALUES($1)`, [patient])
        const doctor = (await client.query(`INSERT INTO "${schema}".users(full_name,email,password_hash,role) VALUES('Synthetic migration Doctor','migration-doctor@example.test','non-login-fixture','doctor') RETURNING id`)).rows[0].id
        await client.query(`INSERT INTO "${schema}".doctor_profiles(user_id,qualification) VALUES($1,'Synthetic migration fixture')`, [doctor])
        const block = (await client.query(`INSERT INTO "${schema}".availability_blocks(doctor_id,start_at,end_at,effective_fee) VALUES($1,'2035-01-01T10:00:00Z','2035-01-01T10:30:00Z',0) RETURNING id`, [doctor])).rows[0].id
        const slot = (await client.query(`INSERT INTO "${schema}".slots(availability_block_id,start_at,end_at) VALUES($1,'2035-01-01T10:00:00Z','2035-01-01T10:30:00Z') RETURNING id`, [block])).rows[0].id
        const appointment = (await client.query(`INSERT INTO "${schema}".appointments(patient_id,slot_id,fee_snapshot) VALUES($1,$2,0) RETURNING id`, [patient,slot])).rows[0].id
        await client.query(`INSERT INTO "${schema}".consultations(appointment_id,notes) VALUES($1,'Synthetic relationship preservation fixture')`, [appointment])
        const paymentValues = [patient, doctor, slot]
        await client.query(`INSERT INTO "${schema}".booking_payments
          (patient_id,doctor_id,slot_id,idempotency_key,status,amount_paise,fee_snapshot_inr,refunded_paise,refund_status,reservation_expires_at)
          VALUES ($1,$2,$3,'migration-stale','uncertain',25000,250,0,'none',clock_timestamp()-interval '1 hour'),
          ($1,$2,$3,'migration-live','uncertain',25000,250,0,'none',clock_timestamp()+interval '1 hour'),
          ($1,$2,$3,'migration-partial','captured',25000,250,1000,'partially_refunded',clock_timestamp()-interval '1 hour')`, paymentValues)
        const tables = (await client.query("SELECT tablename FROM pg_tables WHERE schemaname=$1 AND tablename NOT IN ('pgmigrations','booking_payments') ORDER BY tablename", [schema])).rows
        const fingerprint = async table => (await client.query(`SELECT count(*)::int AS count,md5(string_agg(row_to_json(x)::text,E'\\n' ORDER BY row_to_json(x)::text)) AS hash FROM "${schema}"."${table}" x`)).rows[0]
        const legacy = new Map()
        for (const { tablename } of tables) legacy.set(tablename, await fingerprint(tablename))
        const before = (await client.query(`SELECT * FROM "${schema}".pgmigrations ORDER BY id`)).rows
        expect(await runner(options)).toHaveLength(1)
        expect((await client.query(`SELECT * FROM "${schema}".pgmigrations ORDER BY id LIMIT 23`)).rows).toEqual(before)
        expect((await client.query(`SELECT full_name FROM "${schema}".users WHERE email='migration@example.test'`)).rows[0].full_name).toBe('Synthetic migration sentinel')
        for (const [table, expected] of legacy) expect(await fingerprint(table), table).toEqual(expected)
        const payments = (await client.query(`SELECT idempotency_key, status, amount_paise, refunded_paise, refund_status,
          refund_legacy_review_required FROM "${schema}".booking_payments ORDER BY id`)).rows
        expect(payments).toEqual([
          { idempotency_key: 'migration-stale', status: 'expired', amount_paise: 25000, refunded_paise: 0,
            refund_status: 'none', refund_legacy_review_required: false },
          { idempotency_key: 'migration-live', status: 'uncertain', amount_paise: 25000, refunded_paise: 0,
            refund_status: 'none', refund_legacy_review_required: false },
          { idempotency_key: 'migration-partial', status: 'captured', amount_paise: 25000, refunded_paise: 1000,
            refund_status: 'partially_refunded', refund_legacy_review_required: true },
        ])
        await expect(client.query(`INSERT INTO "${schema}".booking_payments
          (patient_id,doctor_id,slot_id,amount_paise,fee_snapshot_inr,reservation_expires_at)
          VALUES ($1,$2,$3,25000,250,clock_timestamp()+interval '1 hour')`, paymentValues))
          .rejects.toMatchObject({ code: '23505', constraint: 'booking_payments_held_slot_unique' })
      } else {
        expect(await runner(options)).toHaveLength(24)
      }
      expect((await client.query(`SELECT count(*)::int AS count FROM "${schema}".pgmigrations`)).rows[0].count).toBe(24)
      expect((await client.query('SELECT to_regclass($1) AS table', [`${schema}.medicines`])).rows[0].table).toBeTruthy()
      expect((await client.query('SELECT to_regclass($1) AS table', [`${schema}.article_cover_objects`])).rows[0].table).toBeTruthy()
      expect((await client.query(`SELECT count(*)::int AS count FROM "${schema}".booking_processed_refunds`)).rows[0].count).toBe(0)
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
