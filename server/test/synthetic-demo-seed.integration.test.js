import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase } from '../src/config/test-database.js'
import { getPool } from '../src/db/pool.js'
import { runSyntheticDemoSeed } from '../src/seed/synthetic-demo-seed.js'

const hasDatabase = Boolean(process.env.TEST_DATABASE_URL)

describe.skipIf(!hasDatabase)('Synthetic demonstration seed idempotency', () => {
  let pool

  beforeAll(async () => {
    pool = getPool()
    await assertConnectedTestDatabase(pool)
  })

  beforeEach(async () => {
    await assertConnectedTestDatabase(pool)
    await pool.query(
      'TRUNCATE appointment_document_shares, patient_documents, consultation_prescription_items, consultations, appointments, slots, availability_blocks, recurring_availability_rules, doctor_credential_documents, doctor_verification_reviews, doctor_verifications, doctor_specializations, doctor_profiles, patient_profiles, specialization_search_terms, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )
  })

  afterAll(async () => {
    await assertConnectedTestDatabase(pool)
    await pool.query(
      'TRUNCATE appointment_document_shares, patient_documents, consultation_prescription_items, consultations, appointments, slots, availability_blocks, recurring_availability_rules, doctor_credential_documents, doctor_verification_reviews, doctor_verifications, doctor_specializations, doctor_profiles, patient_profiles, specialization_search_terms, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )
  })

  it('supports dry-run without writing and runs idempotently without duplicating records', async () => {
    const drySummary = await runSyntheticDemoSeed(pool, { dryRun: true })
    expect(drySummary.dryRun).toBe(true)
    expect(drySummary.approvedDoctorsCreated).toBe(14)

    const afterDry = await pool.query('SELECT count(*)::int AS c FROM users')
    expect(afterDry.rows[0].c).toBe(0)

    const firstRun = await runSyntheticDemoSeed(pool, { dryRun: false })
    expect(firstRun.approvedDoctorsCreated).toBe(14)
    expect(firstRun.pendingDoctorsCreated).toBe(3)
    expect(firstRun.rejectedDoctorsCreated).toBe(2)
    expect(firstRun.incompleteDoctorsCreated).toBe(2)
    expect(firstRun.patientsCreated).toBe(5)
    expect(firstRun.appointmentsCreated).toBe(2)
    expect(firstRun.consultationsCreated).toBe(1)
    expect(firstRun.patientDocumentsCreated).toBe(1)
    const verificationExamples = await pool.query(`SELECT
      (SELECT count(*)::int FROM doctor_verifications WHERE status='pending') AS pending,
      (SELECT count(*)::int FROM doctor_verifications WHERE status='missing_credentials') AS incomplete`)
    expect(verificationExamples.rows[0]).toEqual({ pending: 3, incomplete: 2 })

    const countsAfterFirst = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM doctor_verifications WHERE status = 'approved') AS approved_docs,
        (SELECT count(*)::int FROM slots) AS slots,
        (SELECT count(*)::int FROM appointments) AS appointments
    `)

    const secondRun = await runSyntheticDemoSeed(pool, { dryRun: false })
    expect(secondRun.approvedDoctorsCreated).toBe(0)
    expect(secondRun.pendingDoctorsCreated).toBe(0)
    expect(secondRun.rejectedDoctorsCreated).toBe(0)
    expect(secondRun.incompleteDoctorsCreated).toBe(0)
    expect(secondRun.patientsCreated).toBe(0)
    expect(secondRun.availabilityBlocksCreated).toBe(0)
    expect(secondRun.slotsCreated).toBe(0)
    expect(secondRun.appointmentsCreated).toBe(0)

    const countsAfterSecond = await pool.query(`
      SELECT
        (SELECT count(*)::int FROM users) AS users,
        (SELECT count(*)::int FROM doctor_verifications WHERE status = 'approved') AS approved_docs,
        (SELECT count(*)::int FROM slots) AS slots,
        (SELECT count(*)::int FROM appointments) AS appointments
    `)
    expect(countsAfterSecond.rows[0]).toEqual(countsAfterFirst.rows[0])
  })

  it('refuses an existing unrelated identity and rolls back without promoting it', async () => {
    await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES('Existing Patient','seed.demo.admin@medreach.example.test','unusable','patient')")
    await expect(runSyntheticDemoSeed(pool)).rejects.toThrow('identity collision')
    const users = await pool.query('SELECT role,full_name FROM users')
    expect(users.rows).toEqual([{ role: 'patient', full_name: 'Existing Patient' }])
    expect((await pool.query('SELECT count(*)::int AS count FROM doctor_profiles')).rows[0].count).toBe(0)
  })
})
