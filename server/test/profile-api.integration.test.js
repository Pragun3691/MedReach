import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import session from 'express-session'
import request from 'supertest'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createAuthRepository } from '../src/data-access/auth.repository.js'
import { createProfileRepository } from '../src/data-access/profile.repository.js'
import { createAuthService } from '../src/services/auth.service.js'
import { createProfileService } from '../src/services/profile.service.js'
import { hashPassword } from '../src/security/password.js'

import { assertConnectedTestDatabase } from '../src/config/test-database.js'

const databaseUrl = process.env.TEST_DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

function migrationSql(migration) {
  const pgm = new MigrationBuilder({
    query: () => { throw new Error('SQL generation only') },
    select: () => { throw new Error('SQL generation only') },
  }, undefined, false, console)
  migration(pgm)
  return pgm.getSql()
}

const password = 'Local profile password 2026'

withDatabase('patient and doctor profile PostgreSQL and HTTP integration', () => {
  let basePool
  let pool
  let schema
  let app
  let patientId
  let doctorId

  async function loginAs(email) {
    const agent = request.agent(app)
    const loginRes = await agent.post('/api/auth/login').send({ email, password })
    expect(loginRes.status).toBe(200)
    const csrfRes = await agent.get('/api/auth/csrf')
    expect(csrfRes.status).toBe(200)
    return { agent, csrf: csrfRes.body.csrfToken }
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl)
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error('Profile integration tests require a disposable localhost database')
    }

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    await assertConnectedTestDatabase(basePool)
    schema = `profiles_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 8,
      statement_timeout: 5000,
    })

    const migrationsDir = new URL('../migrations/', import.meta.url)
    for (const file of (await readdir(migrationsDir)).sort()) {
      if (!file.endsWith('.js')) continue
      const migration = await import(new URL(file, migrationsDir))
      await pool.query(migrationSql(migration.up))
    }

    await pool.query("INSERT INTO specializations (id, name) VALUES (1, 'General Medicine'), (2, 'Cardiology')")

    const passwordHash = await hashPassword(password)
    patientId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Asha Devi', 'asha@example.test', $1, 'patient') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query(
      `INSERT INTO patient_profiles (user_id, date_of_birth, gender, city, district, blood_group, allergies)
       VALUES ($1, '1990-04-12', 'female', 'Jaipur', 'Jaipur', 'O+', 'Penicillin')`,
      [patientId],
    )

    doctorId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Vikram Rao', 'vikram@example.test', $1, 'doctor') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query(
      `INSERT INTO doctor_profiles (user_id, qualification, experience_years, bio, clinic_name, clinic_city, clinic_district, default_fee)
       VALUES ($1, 'MBBS, MD', 12, 'General physician', 'Care Clinic', 'Pune', 'Pune', 500)`,
      [doctorId],
    )
    await pool.query('INSERT INTO doctor_specializations (doctor_id, specialization_id) VALUES ($1, 1), ($1, 2)', [doctorId])
    const adminId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Admin User', 'admin@example.test', $1, 'admin') RETURNING id`,
      [passwordHash],
    )).rows[0].id

    await pool.query(
      `INSERT INTO doctor_verifications (
         doctor_id, registration_number, issuing_authority, status, submitted_at, reviewed_by_user_id, reviewed_at
       )
       VALUES ($1, 'MCI-998877', 'National Medical Commission', 'approved', current_timestamp, $2, current_timestamp)`,
      [doctorId, adminId],
    )

    const provider = () => pool
    const auth = createAuthService(createAuthRepository(provider))
    const profiles = createProfileService(createProfileRepository(provider))
    app = createApp({
      auth,
      profiles,
      sessionMiddleware: session({
        secret: 'profile-integration-secret-32chars',
        resave: false,
        saveUninitialized: false,
      }),
    })
  })

  afterAll(async () => {
    await pool?.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
    await basePool?.end()
  })

  it('allows patients to view and update personal profile with CSRF and validation without exposing passwordHash', async () => {
    expect((await request(app).get('/api/patients/me/profile')).status).toBe(401)

    const patient = await loginAs('asha@example.test')
    const doctor = await loginAs('vikram@example.test')
    const admin = await loginAs('admin@example.test')

    expect((await doctor.agent.get('/api/patients/me/profile')).status).toBe(403)
    expect((await admin.agent.get('/api/patients/me/profile')).status).toBe(403)

    const getRes = await patient.agent.get('/api/patients/me/profile')
    expect(getRes.status).toBe(200)
    expect(getRes.headers['cache-control']).toBe('no-store')
    expect(getRes.body.profile).toMatchObject({
      fullName: 'Asha Devi',
      email: 'asha@example.test',
      role: 'patient',
      dateOfBirth: '1990-04-12',
      gender: 'female',
      city: 'Jaipur',
      district: 'Jaipur',
      bloodGroup: 'O+',
      allergies: 'Penicillin',
    })
    expect(getRes.body.profile.passwordHash).toBeUndefined()
    expect(getRes.body.profile.password_hash).toBeUndefined()

    // Missing CSRF
    expect((await patient.agent.patch('/api/patients/me/profile').send({ city: 'Udaipur' })).status).toBe(403)

    // Rejects immutable/unknown fields
    const forbiddenField = await patient.agent
      .patch('/api/patients/me/profile')
      .set('X-CSRF-Token', patient.csrf)
      .send({ role: 'admin' })
    expect(forbiddenField.status).toBe(400)

    const updateRes = await patient.agent
      .patch('/api/patients/me/profile')
      .set('X-CSRF-Token', patient.csrf)
      .send({
        fullName: 'Asha Sharma',
        city: 'Udaipur',
        allergies: null,
      })
    expect(updateRes.status).toBe(200)
    expect(updateRes.body.profile).toMatchObject({
      fullName: 'Asha Sharma',
      email: 'asha@example.test',
      city: 'Udaipur',
      allergies: null,
      bloodGroup: 'O+',
    })
  })

  it('allows doctors to view credentials and update safe practice fields while keeping verified credentials read-only', async () => {
    expect((await request(app).get('/api/doctors/me/profile')).status).toBe(401)

    const patient = await loginAs('asha@example.test')
    const doctor = await loginAs('vikram@example.test')
    const admin = await loginAs('admin@example.test')

    expect((await patient.agent.get('/api/doctors/me/profile')).status).toBe(403)
    expect((await admin.agent.get('/api/doctors/me/profile')).status).toBe(403)

    const getRes = await doctor.agent.get('/api/doctors/me/profile')
    expect(getRes.status).toBe(200)
    expect(getRes.headers['cache-control']).toBe('no-store')
    expect(getRes.body.profile).toMatchObject({
      fullName: 'Dr. Vikram Rao',
      email: 'vikram@example.test',
      role: 'doctor',
      qualification: 'MBBS, MD',
      experienceYears: 12,
      bio: 'General physician',
      clinicName: 'Care Clinic',
      clinicCity: 'Pune',
      clinicDistrict: 'Pune',
      defaultFee: 500,
      verification: {
        status: 'approved',
        registrationNumber: 'MCI-998877',
        issuingAuthority: 'National Medical Commission',
      },
    })
    expect(getRes.body.profile.specializations).toHaveLength(2)
    expect(getRes.body.profile.passwordHash).toBeUndefined()

    // Missing CSRF
    expect((await doctor.agent.patch('/api/doctors/me/profile').send({ bio: 'Updated' })).status).toBe(403)

    // Rejects modifying verified/protected fields
    for (const payload of [
      { qualification: 'MBBS, DM' },
      { registrationNumber: 'HACK-1' },
      { fullName: 'Dr. Fake' },
      { experienceYears: 30 },
    ]) {
      const badRes = await doctor.agent
        .patch('/api/doctors/me/profile')
        .set('X-CSRF-Token', doctor.csrf)
        .send(payload)
      expect(badRes.status).toBe(400)
    }

    const updateRes = await doctor.agent
      .patch('/api/doctors/me/profile')
      .set('X-CSRF-Token', doctor.csrf)
      .send({
        bio: 'Updated bio for remote consultations',
        clinicCity: 'Mumbai',
        defaultFee: 650,
      })
    expect(updateRes.status).toBe(200)
    expect(updateRes.body.profile).toMatchObject({
      bio: 'Updated bio for remote consultations',
      clinicCity: 'Mumbai',
      defaultFee: 650,
      qualification: 'MBBS, MD',
      verification: {
        status: 'approved',
        registrationNumber: 'MCI-998877',
      },
    })
  })

  it('persists valid state/district pairs, rejects invalid state/district combinations, and preserves legacy null states', async () => {
    // Legacy accounts created without state keep state: null / clinicState: null
    const legacyPatient = await loginAs('asha@example.test')
    const legacyPatientRes = await legacyPatient.agent.get('/api/patients/me/profile')
    expect(legacyPatientRes.status).toBe(200)
    expect(legacyPatientRes.body.profile.state).toBeNull()

    const legacyDoctor = await loginAs('vikram@example.test')
    const legacyDoctorRes = await legacyDoctor.agent.get('/api/doctors/me/profile')
    expect(legacyDoctorRes.status).toBe(200)
    expect(legacyDoctorRes.body.profile.clinicState).toBeNull()

    // Rejects unknown state and mismatched state/district on registration
    const badPatientReg = await request(app).post('/api/auth/register/patient').send({
      fullName: 'Meera Nair',
      email: 'meera.bad@example.test',
      password,
      state: 'Maharashtra',
      district: 'Jaipur',
    })
    expect(badPatientReg.status).toBe(400)

    const badDoctorReg = await request(app).post('/api/auth/register/doctor').send({
      fullName: 'Dr. Kavita Iyer',
      email: 'kavita.bad@example.test',
      password,
      qualification: 'MBBS',
      registrationNumber: 'KA-2026-9001',
      issuingAuthority: 'Karnataka Medical Council',
      experienceYears: 6,
      specializationIds: [1],
      clinicState: 'Atlantis',
      clinicDistrict: 'Pune',
    })
    expect(badDoctorReg.status).toBe(400)

    // Persists valid patient state/district across registration and profile retrieval
    const goodPatientReg = await request(app).post('/api/auth/register/patient').send({
      fullName: 'Meera Nair',
      email: 'meera.good@example.test',
      password,
      state: 'Maharashtra',
      district: 'Pune',
      city: 'Kothrud',
    })
    expect(goodPatientReg.status).toBe(201)

    const meera = await loginAs('meera.good@example.test')
    const meeraProfile = await meera.agent.get('/api/patients/me/profile')
    expect(meeraProfile.status).toBe(200)
    expect(meeraProfile.body.profile).toMatchObject({
      state: 'Maharashtra',
      district: 'Pune',
      city: 'Kothrud',
    })

    // Rejects mismatched state/district on profile PATCH (both full and partial)
    const badPatch = await meera.agent
      .patch('/api/patients/me/profile')
      .set('X-CSRF-Token', meera.csrf)
      .send({ district: 'Jaipur' })
    expect(badPatch.status).toBe(400)

    // Allows updating to another valid state/district pair
    const goodPatch = await meera.agent
      .patch('/api/patients/me/profile')
      .set('X-CSRF-Token', meera.csrf)
      .send({ state: 'Karnataka', district: 'Bengaluru (Bangalore) Urban', city: 'Indiranagar' })
    expect(goodPatch.status).toBe(200)
    expect(goodPatch.body.profile).toMatchObject({
      state: 'Karnataka',
      district: 'Bengaluru (Bangalore) Urban',
      city: 'Indiranagar',
    })

    // Persists valid doctor clinicState/clinicDistrict across registration and profile retrieval
    const goodDoctorReg = await request(app).post('/api/auth/register/doctor').send({
      fullName: 'Dr. Kavita Iyer',
      email: 'kavita.good@example.test',
      password,
      qualification: 'MBBS, MD',
      registrationNumber: 'KA-2026-9002',
      issuingAuthority: 'Karnataka Medical Council',
      experienceYears: 6,
      specializationIds: [1],
      clinicState: 'Karnataka',
      clinicDistrict: 'Mysuru (Mysore)',
      clinicCity: 'Vijayanagar',
    })
    expect(goodDoctorReg.status).toBe(201)

    const kavita = await loginAs('kavita.good@example.test')
    const kavitaProfile = await kavita.agent.get('/api/doctors/me/profile')
    expect(kavitaProfile.status).toBe(200)
    expect(kavitaProfile.body.profile).toMatchObject({
      clinicState: 'Karnataka',
      clinicDistrict: 'Mysuru (Mysore)',
      clinicCity: 'Vijayanagar',
    })
  })
})
