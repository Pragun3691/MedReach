import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import session from 'express-session'
import request from 'supertest'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createAuthRepository } from '../src/data-access/auth.repository.js'
import { createDocumentRepository, documentLimits } from '../src/data-access/document.repository.js'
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

const pdfBytes = Buffer.from('%PDF-1.4\n%synthetic-patient-doc\n')
const jpegBytes = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10])
const pngBytes = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x01])
const password = 'Local test password 2026'

withDatabase('patient medical documents PostgreSQL and HTTP integration', () => {
  let basePool
  let pool
  let schema
  let app
  let repository
  let patientOneId
  let patientTwoId
  let doctorId
  let appointmentId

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
      throw new Error('Patient documents integration tests require a disposable localhost database')
    }

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    await assertConnectedTestDatabase(basePool)
    schema = `docs_api_${randomUUID().replaceAll('-', '')}`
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

    doctorId = (await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Reviewer', 'doc@example.test', $1, 'doctor') RETURNING id`,
      [passwordHash],
    )).rows[0].id
    await pool.query(
      `INSERT INTO doctor_profiles (user_id, qualification, experience_years)
       VALUES ($1, 'MBBS', 6)`,
      [doctorId],
    )

    const blockId = (await pool.query(
      `INSERT INTO availability_blocks (doctor_id, start_at, end_at)
       VALUES ($1, '2026-12-05T10:00:00Z', '2026-12-05T10:30:00Z') RETURNING id`,
      [doctorId],
    )).rows[0].id
    const slotId = (await pool.query(
      `INSERT INTO slots (availability_block_id, start_at, end_at)
       VALUES ($1, '2026-12-05T10:00:00Z', '2026-12-05T10:30:00Z') RETURNING id`,
      [blockId],
    )).rows[0].id
    appointmentId = (await pool.query(
      `INSERT INTO appointments (patient_id, slot_id, status)
       VALUES ($1, $2, 'booked') RETURNING id`,
      [patientOneId, slotId],
    )).rows[0].id

    const provider = () => pool
    repository = createDocumentRepository(provider)
    const auth = createAuthService(createAuthRepository(provider))
    const documents = createDocumentService(repository)
    const sessionMiddleware = session({
      secret: 'integration-test-session-secret-32chars',
      resave: false,
      saveUninitialized: false,
    })
    app = createApp({ auth, documents, sessionMiddleware })
  })

  beforeEach(async () => {
    await pool.query('DELETE FROM appointment_document_shares')
    await pool.query('DELETE FROM patient_documents')
    await pool.query('DELETE FROM document_audit_logs')
  })

  afterAll(async () => {
    await pool?.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    }
    await basePool?.end()
  })

  it('supports upload, metadata listing, binary download, cross-patient 404, and deletion with audit preservation', async () => {
    const p1 = await loginAs('p1@example.test')
    const p2 = await loginAs('p2@example.test')

    const uploadRes = await p1.agent
      .post('/api/documents')
      .set('X-CSRF-Token', p1.csrf)
      .set('X-Document-Filename', 'cbc-report.pdf')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(uploadRes.status).toBe(201)
    const docId = uploadRes.body.document.id

    await pool.query(
      `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
       VALUES ($1, $2, $3)`,
      [docId, appointmentId, patientOneId],
    )

    const p2List = await p2.agent.get('/api/documents/me')
    expect(p2List.status).toBe(200)
    expect(p2List.body.documents).toEqual([])

    expect((await p2.agent.get(`/api/documents/${docId}/download`)).status).toBe(404)
    expect((await p2.agent.delete(`/api/documents/${docId}`).set('X-CSRF-Token', p2.csrf)).status).toBe(404)

    const downloadRes = await p1.agent.get(`/api/documents/${docId}/download`)
    expect(downloadRes.status).toBe(200)
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff')
    expect(downloadRes.headers['content-disposition']).toBe('attachment; filename="cbc-report.pdf"; filename*=UTF-8\'\'cbc-report.pdf')
    expect(Buffer.compare(downloadRes.body, pdfBytes)).toBe(0)

    const deleteRes = await p1.agent.delete(`/api/documents/${docId}`).set('X-CSRF-Token', p1.csrf)
    expect(deleteRes.status).toBe(204)

    const remainingShares = await pool.query('SELECT count(*)::int AS count FROM appointment_document_shares WHERE document_id = $1', [docId])
    expect(remainingShares.rows[0].count).toBe(0)

    const auditRows = await pool.query(
      'SELECT actor_user_id::int AS actor_user_id, actor_role, action, document_id::int AS document_id FROM document_audit_logs WHERE document_id = $1 ORDER BY id',
      [docId],
    )
    expect(auditRows.rows).toEqual([
      { actor_user_id: Number(patientOneId), actor_role: 'patient', action: 'upload', document_id: docId },
      { actor_user_id: Number(patientOneId), actor_role: 'patient', action: 'download', document_id: docId },
      { actor_user_id: Number(patientOneId), actor_role: 'patient', action: 'delete', document_id: docId },
    ])
  })

  it('enforces the 10-document patient limit, 20 MiB patient quota, and 100 MiB global quota under concurrency', async () => {
    const p1 = await loginAs('p1@example.test')

    for (let index = 0; index < documentLimits.maxFilesPerPatient; index += 1) {
      const res = await p1.agent
        .post('/api/documents')
        .set('X-CSRF-Token', p1.csrf)
        .set('X-Document-Filename', `doc-${index}.jpg`)
        .set('Content-Type', 'image/jpeg')
        .send(jpegBytes)
      expect(res.status).toBe(201)
    }

    const eleventh = await p1.agent
      .post('/api/documents')
      .set('X-CSRF-Token', p1.csrf)
      .set('X-Document-Filename', 'doc-10.png')
      .set('Content-Type', 'image/png')
      .send(pngBytes)
    expect(eleventh.status).toBe(409)
    expect(eleventh.body.error.code).toBe('DOCUMENT_COUNT_LIMIT_EXCEEDED')

    await pool.query('DELETE FROM patient_documents')

    const customLimits = {
      ...documentLimits,
      maxFilesPerPatient: 20,
      maxBytesPerPatient: 16,
      maxGlobalBytes: 24,
    }
    const concurrentUploads = await Promise.allSettled([
      repository.createForPatient({ patientId: patientOneId, filename: 'a.png', mimeType: 'image/png', byteSize: pngBytes.length, content: pngBytes, limits: customLimits }),
      repository.createForPatient({ patientId: patientOneId, filename: 'b.png', mimeType: 'image/png', byteSize: pngBytes.length, content: pngBytes, limits: customLimits }),
      repository.createForPatient({ patientId: patientTwoId, filename: 'c.png', mimeType: 'image/png', byteSize: pngBytes.length, content: pngBytes, limits: customLimits }),
      repository.createForPatient({ patientId: patientTwoId, filename: 'd.png', mimeType: 'image/png', byteSize: pngBytes.length, content: pngBytes, limits: customLimits }),
    ])

    const fulfilled = concurrentUploads.filter(item => item.status === 'fulfilled')
    const rejected = concurrentUploads.filter(item => item.status === 'rejected')
    expect(fulfilled).toHaveLength(2)
    expect(rejected).toHaveLength(2)

    const p1Total = await pool.query('SELECT COALESCE(SUM(byte_size), 0)::int AS total FROM patient_documents WHERE patient_id = $1', [patientOneId])
    const globalTotal = await pool.query('SELECT COALESCE(SUM(byte_size), 0)::int AS total FROM patient_documents')
    expect(p1Total.rows[0].total).toBeLessThanOrEqual(customLimits.maxBytesPerPatient)
    expect(globalTotal.rows[0].total).toBeLessThanOrEqual(customLimits.maxGlobalBytes)
  })
})
