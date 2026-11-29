import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import session from 'express-session'
import request from 'supertest'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createAppointmentRepository } from '../src/data-access/appointment.repository.js'
import { createAuthRepository } from '../src/data-access/auth.repository.js'
import { createDocumentRepository } from '../src/data-access/document.repository.js'
import { createAppointmentService } from '../src/services/appointment.service.js'
import { createAuthService } from '../src/services/auth.service.js'
import { createDocumentService } from '../src/services/document.service.js'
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

const pdfBytes = Buffer.from('%PDF-1.4\n%synthetic-shared-doc\n')
const pngBytes = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x02])
const password = 'Local share password 2026'

withDatabase('appointment document sharing & doctor authorization integration', () => {
  let basePool
  let pool
  let schema
  let app
  let patientOneId
  let patientTwoId
  let doctorOneId
  let doctorTwoId
  let slotIndex = 0

  async function loginAs(email) {
    const agent = request.agent(app)
    const loginRes = await agent.post('/api/auth/login').send({ email, password })
    expect(loginRes.status).toBe(200)
    const csrfRes = await agent.get('/api/auth/csrf')
    expect(csrfRes.status).toBe(200)
    return { agent, csrf: csrfRes.body.csrfToken }
  }

  async function createAppointment({ patientId, doctorId, status = 'booked', consultationFinished = false, startConsultation = false, cancelledBy = null }) {
    slotIndex += 1
    const day = String((slotIndex % 25) + 1).padStart(2, '0')
    const startAt = `2026-12-${day}T10:00:00Z`
    const endAt = `2026-12-${day}T10:30:00Z`

    const blockId = (await pool.query(
      `INSERT INTO availability_blocks (doctor_id, start_at, end_at)
       VALUES ($1, $2, $3) RETURNING id`,
      [doctorId, startAt, endAt],
    )).rows[0].id
    const slotId = (await pool.query(
      `INSERT INTO slots (availability_block_id, start_at, end_at)
       VALUES ($1, $2, $3) RETURNING id`,
      [blockId, startAt, endAt],
    )).rows[0].id
    const appointmentId = (await pool.query(
      `INSERT INTO appointments (patient_id, slot_id, status, cancelled_by_user_id, cancelled_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [patientId, slotId, status, status === 'cancelled' ? (cancelledBy ?? patientId) : null, status === 'cancelled' ? new Date() : null],
    )).rows[0].id

    if (startConsultation || consultationFinished) {
      await pool.query(
        `INSERT INTO consultations (appointment_id, started_at, finished_at)
         VALUES ($1, current_timestamp - interval '10 minutes', $2)`,
        [appointmentId, consultationFinished ? new Date() : null],
      )
    }

    return Number(appointmentId)
  }

  async function uploadDoc(clientSession, filename = 'lab.pdf', bytes = pdfBytes, contentType = 'application/pdf') {
    const res = await clientSession.agent
      .post('/api/documents')
      .set('X-CSRF-Token', clientSession.csrf)
      .set('X-Document-Filename', encodeURIComponent(filename))
      .set('Content-Type', contentType)
      .send(bytes)
    expect(res.status).toBe(201)
    return res.body.document.id
  }

  beforeAll(async () => {
    const url = new URL(databaseUrl)
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
      throw new Error('Sharing integration tests require a disposable localhost database')
    }

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    await assertConnectedTestDatabase(basePool)
    schema = `doc_share_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 12,
      statement_timeout: 5000,
    })

    const migrationsDir = new URL('../migrations/', import.meta.url)
    for (const file of (await readdir(migrationsDir)).sort()) {
      if (!file.endsWith('.js')) continue
      const migration = await import(new URL(file, migrationsDir))
      await pool.query(migrationSql(migration.up))
    }

    const passwordHash = await hashPassword(password)
    patientOneId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Patient One', 'p1@example.test', $1, 'patient') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientOneId])

    patientTwoId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Patient Two', 'p2@example.test', $1, 'patient') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientTwoId])

    doctorOneId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. One', 'd1@example.test', $1, 'doctor') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query('INSERT INTO doctor_profiles (user_id, qualification, experience_years) VALUES ($1, $2, 8)', [doctorOneId, 'MBBS'])

    doctorTwoId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Two', 'd2@example.test', $1, 'doctor') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query('INSERT INTO doctor_profiles (user_id, qualification, experience_years) VALUES ($1, $2, 4)', [doctorTwoId, 'MBBS'])

    await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Admin User', 'admin@example.test', $1, 'admin')`,
      [passwordHash],
    )

    const provider = () => pool
    const auth = createAuthService(createAuthRepository(provider))
    const appointments = createAppointmentService(createAppointmentRepository(provider))
    const documents = createDocumentService(createDocumentRepository(provider))
    const sessionMiddleware = session({
      secret: 'share-integration-session-secret-32c',
      resave: false,
      saveUninitialized: false,
    })
    app = createApp({ auth, appointments, documents, sessionMiddleware })
  })

  beforeEach(async () => {
    await pool.query('UPDATE users SET is_enabled = true')
    await pool.query('DELETE FROM document_audit_logs')
    await pool.query('DELETE FROM consultations')
    await pool.query('DELETE FROM appointment_document_shares')
    await pool.query('DELETE FROM appointments')
    await pool.query('DELETE FROM slots')
    await pool.query('DELETE FROM availability_blocks')
    await pool.query('DELETE FROM patient_documents')
  })

  afterAll(async () => {
    await pool?.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
    await basePool?.end()
  })

  it('supports explicit consent sharing, doctor pre/active-consultation access, duplicate sharing, revocation, re-sharing, and fresh consent per appointment', async () => {
    const p1 = await loginAs('p1@example.test')
    const p2 = await loginAs('p2@example.test')
    const d1 = await loginAs('d1@example.test')
    const d2 = await loginAs('d2@example.test')
    const admin = await loginAs('admin@example.test')

    const appt1 = await createAppointment({ patientId: patientOneId, doctorId: doctorOneId, status: 'booked' })
    const appt2SameDoctor = await createAppointment({ patientId: patientOneId, doctorId: doctorOneId, status: 'booked' })
    const sharedDocId = await uploadDoc(p1, 'रिपोर्ट.pdf')
    const unsharedDocId = await uploadDoc(p1, 'private.png', pngBytes, 'image/png')
    const p2DocId = await uploadDoc(p2, 'other-patient.pdf')

    // Missing CSRF on share/revoke
    expect((await p1.agent.post(`/api/appointments/${appt1}/documents/${sharedDocId}/share`)).status).toBe(403)
    expect((await p1.agent.delete(`/api/appointments/${appt1}/documents/${sharedDocId}/share`)).status).toBe(403)

    // Admin has no clinical document access
    expect((await admin.agent.get(`/api/appointments/${appt1}/documents`)).status).toBe(403)
    expect((await admin.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(403)

    // Wrong patient cannot share/list/revoke on appt1, and p1 cannot share p2's doc
    expect((await p2.agent.get(`/api/appointments/${appt1}/documents`)).status).toBe(404)
    expect((await p2.agent.post(`/api/appointments/${appt1}/documents/${p2DocId}/share`).set('X-CSRF-Token', p2.csrf)).status).toBe(404)
    expect((await p1.agent.post(`/api/appointments/${appt1}/documents/${p2DocId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(404)

    // Unshared docs are invisible and undownloadable to assigned doctor
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents`)).body.documents).toEqual([])
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(404)
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents/${unsharedDocId}/download`)).status).toBe(404)

    // Patient shares explicit document -> allowed before consultation starts
    const shareRes = await p1.agent.post(`/api/appointments/${appt1}/documents/${sharedDocId}/share`).set('X-CSRF-Token', p1.csrf)
    expect(shareRes.status).toBe(200)
    expect(shareRes.body.document.id).toBe(sharedDocId)
    expect(shareRes.body.document.sharedAt).toBeTruthy()

    // Duplicate share is idempotent and does not add a duplicate audit row
    const dupShareRes = await p1.agent.post(`/api/appointments/${appt1}/documents/${sharedDocId}/share`).set('X-CSRF-Token', p1.csrf)
    expect(dupShareRes.status).toBe(200)

    // Wrong doctor is denied
    expect((await d2.agent.get(`/api/appointments/${appt1}/documents`)).status).toBe(404)
    expect((await d2.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(404)

    // Assigned doctor lists metadata only and downloads with safe headers before consultation starts
    const d1List = await d1.agent.get(`/api/appointments/${appt1}/documents`)
    expect(d1List.status).toBe(200)
    expect(d1List.headers['cache-control']).toBe('no-store')
    expect(d1List.body.documents).toHaveLength(1)
    expect(d1List.body.documents[0].filename).toBe('रिपोर्ट.pdf')
    expect(d1List.body.documents[0].content).toBeUndefined()

    const d1Download = await d1.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)
    expect(d1Download.status).toBe(200)
    expect(d1Download.headers['cache-control']).toBe('no-store')
    expect(d1Download.headers['x-content-type-options']).toBe('nosniff')
    expect(d1Download.headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('रिपोर्ट.pdf')}`)
    expect(Buffer.compare(d1Download.body, pdfBytes)).toBe(0)

    // New appointment with the same doctor requires fresh consent
    expect((await d1.agent.get(`/api/appointments/${appt2SameDoctor}/documents`)).body.documents).toEqual([])
    expect((await d1.agent.get(`/api/appointments/${appt2SameDoctor}/documents/${sharedDocId}/download`)).status).toBe(404)

    // Access remains allowed during active consultation
    await pool.query('INSERT INTO consultations (appointment_id) VALUES ($1)', [appt1])
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(200)

    // Revoke immediately blocks doctor access
    const revokeRes = await p1.agent.delete(`/api/appointments/${appt1}/documents/${sharedDocId}/share`).set('X-CSRF-Token', p1.csrf)
    expect(revokeRes.status).toBe(204)
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents`)).body.documents).toEqual([])
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(404)

    // Re-share reactivates existing row
    const reshareRes = await p1.agent.post(`/api/appointments/${appt1}/documents/${sharedDocId}/share`).set('X-CSRF-Token', p1.csrf)
    expect(reshareRes.status).toBe(200)
    expect((await d1.agent.get(`/api/appointments/${appt1}/documents/${sharedDocId}/download`)).status).toBe(200)

    const auditActions = (await pool.query(
      'SELECT actor_role, action, appointment_id::int AS appointment_id FROM document_audit_logs WHERE document_id = $1 ORDER BY id',
      [sharedDocId],
    )).rows
    expect(auditActions).toEqual([
      { actor_role: 'patient', action: 'upload', appointment_id: null },
      { actor_role: 'patient', action: 'share', appointment_id: appt1 },
      { actor_role: 'doctor', action: 'download', appointment_id: appt1 },
      { actor_role: 'doctor', action: 'download', appointment_id: appt1 },
      { actor_role: 'patient', action: 'revoke', appointment_id: appt1 },
      { actor_role: 'patient', action: 'share', appointment_id: appt1 },
      { actor_role: 'doctor', action: 'download', appointment_id: appt1 },
    ])
  })

  it('denies doctor access for completed, cancelled, no_show, and rescheduled appointments while allowing patient revocation', async () => {
    const p1 = await loginAs('p1@example.test')
    const d1 = await loginAs('d1@example.test')
    const docId = await uploadDoc(p1, 'history.pdf')

    for (const [status, consultationFinished] of [
      ['completed', true],
      ['cancelled', false],
      ['no_show', false],
      ['rescheduled', false],
    ]) {
      const apptId = await createAppointment({ patientId: patientOneId, doctorId: doctorOneId, status: 'booked' })
      expect((await p1.agent.post(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(200)

      if (consultationFinished) {
        await pool.query('INSERT INTO consultations (appointment_id, finished_at) VALUES ($1, current_timestamp)', [apptId])
      }
      await pool.query(
        `UPDATE appointments
         SET status = $2::varchar(20),
             cancelled_by_user_id = CASE WHEN $2::text = 'cancelled' THEN $3::bigint ELSE NULL END,
             cancelled_at = CASE WHEN $2::text = 'cancelled' THEN current_timestamp ELSE NULL END
         WHERE id = $1`,
        [apptId, status, patientOneId],
      )

      expect((await d1.agent.get(`/api/appointments/${apptId}/documents`)).status).toBe(404)
      expect((await d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`)).status).toBe(404)

      const docTwo = await uploadDoc(p1, `extra-${status}.pdf`)
      expect((await p1.agent.post(`/api/appointments/${apptId}/documents/${docTwo}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(409)

      // Patient can still revoke even after appointment becomes ineligible
      expect((await p1.agent.delete(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(204)
    }
  })

  it('handles deleted documents, disabled accounts, and concurrent download vs revocation safely', async () => {
    const p1 = await loginAs('p1@example.test')
    const d1 = await loginAs('d1@example.test')
    const apptId = await createAppointment({ patientId: patientOneId, doctorId: doctorOneId, status: 'booked' })
    const docId = await uploadDoc(p1, 'concurrent.pdf')

    expect((await p1.agent.post(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(200)

    const concurrent = await Promise.all([
      d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`),
      p1.agent.delete(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf),
    ])
    expect([200, 404]).toContain(concurrent[0].status)
    expect(concurrent[1].status).toBe(204)
    expect((await d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`)).status).toBe(404)

    // Re-share then delete document -> doctor immediately gets 404 and audit history survives
    expect((await p1.agent.post(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(200)
    expect((await p1.agent.delete(`/api/documents/${docId}`).set('X-CSRF-Token', p1.csrf)).status).toBe(204)
    expect((await d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`)).status).toBe(404)

    const auditCount = (await pool.query('SELECT count(*)::int AS count FROM document_audit_logs WHERE document_id = $1', [docId])).rows[0].count
    expect(auditCount).toBeGreaterThanOrEqual(4)

    // Disabled doctor is rejected
    await pool.query('UPDATE users SET is_enabled = false WHERE id = $1', [doctorOneId])
    expect((await d1.agent.get(`/api/appointments/${apptId}/documents`)).status).toBe(403)
  })

  it('keeps existing appointment routes unaffected without duplicate auth and returns 404 for unknown appointment subroutes', async () => {
    const getSessionUserSpy = vi.fn(async id => ({
      id,
      fullName: 'Patient Spy',
      email: 'p1@example.test',
      role: 'patient',
      isEnabled: true,
    }))
    const auth = {
      async authenticate() {
        return { id: Number(patientOneId), fullName: 'Patient Spy', email: 'p1@example.test', role: 'patient', isEnabled: true }
      },
      getSessionUser: getSessionUserSpy,
    }
    const appointments = {
      async listForPatient() {
        return { upcoming: [], history: [] }
      },
    }
    const documents = createDocumentService(createDocumentRepository(() => pool))
    const isolatedApp = createApp({
      auth,
      appointments,
      documents,
      sessionMiddleware: session({
        secret: 'isolated-route-test-secret-32chars',
        resave: false,
        saveUninitialized: false,
      }),
    })

    expect((await request(isolatedApp).get('/api/appointments/nonexistent/unknown')).status).toBe(404)

    const agent = request.agent(isolatedApp)
    expect((await agent.post('/api/auth/login').send({ email: 'p1@example.test', password })).status).toBe(200)
    getSessionUserSpy.mockClear()

    const listApptsRes = await agent.get('/api/appointments/me')
    expect(listApptsRes.status).toBe(200)
    expect(listApptsRes.headers['cache-control']).toBeUndefined()
    expect(getSessionUserSpy).toHaveBeenCalledTimes(1)

    expect((await agent.get('/api/appointments/nonexistent/unknown')).status).toBe(404)
  })

  it('handles concurrent doctor download and metadata listing against consultation completion and document deletion', async () => {
    const p1 = await loginAs('p1@example.test')
    const d1 = await loginAs('d1@example.test')
    const apptId = await createAppointment({
      patientId: patientOneId,
      doctorId: doctorOneId,
      status: 'booked',
      startConsultation: true,
    })
    const docId = await uploadDoc(p1, 'race-complete.pdf')
    expect((await p1.agent.post(`/api/appointments/${apptId}/documents/${docId}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(200)

    const [downloadDuringFinish, listDuringFinish, finishRes] = await Promise.all([
      d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`),
      d1.agent.get(`/api/appointments/${apptId}/documents`),
      d1.agent.post(`/api/appointments/${apptId}/consultation/finish`).set('X-CSRF-Token', d1.csrf),
    ])
    expect(finishRes.status).toBe(200)
    expect([200, 404]).toContain(downloadDuringFinish.status)
    expect([200, 404]).toContain(listDuringFinish.status)

    expect((await d1.agent.get(`/api/appointments/${apptId}/documents`)).status).toBe(404)
    expect((await d1.agent.get(`/api/appointments/${apptId}/documents/${docId}/download`)).status).toBe(404)

    // Concurrent doctor download vs document deletion
    const apptTwo = await createAppointment({
      patientId: patientOneId,
      doctorId: doctorOneId,
      status: 'booked',
      startConsultation: true,
    })
    const docTwo = await uploadDoc(p1, 'race-delete.pdf')
    expect((await p1.agent.post(`/api/appointments/${apptTwo}/documents/${docTwo}/share`).set('X-CSRF-Token', p1.csrf)).status).toBe(200)

    const [downloadDuringDelete, deleteRes] = await Promise.all([
      d1.agent.get(`/api/appointments/${apptTwo}/documents/${docTwo}/download`),
      p1.agent.delete(`/api/documents/${docTwo}`).set('X-CSRF-Token', p1.csrf),
    ])
    expect(deleteRes.status).toBe(204)
    expect([200, 404]).toContain(downloadDuringDelete.status)
    expect((await d1.agent.get(`/api/appointments/${apptTwo}/documents/${docTwo}/download`)).status).toBe(404)
  })
})
