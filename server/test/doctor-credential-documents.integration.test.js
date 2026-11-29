import { pdfBytes as syntheticPdf, pngBytes as syntheticPng } from './helpers/document-fixtures.js'
import request from 'supertest'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { down as migrationDown } from '../migrations/1790900000000_add-doctor-credential-documents.js'
import { createApp } from '../src/app.js'
import { getPool } from '../src/db/pool.js'
import { assertConnectedTestDatabase } from '../src/config/test-database.js'
import { hashPassword } from '../src/security/password.js'

const hasDatabase = Boolean(process.env.TEST_DATABASE_URL)


async function getCsrf(agent) {
  const res = await agent.get('/api/auth/csrf').expect(200)
  return res.body.csrfToken
}

describe('Doctor credential documents migration', () => {
  it('keeps migration 1790900000000 forward-only', () => {
    expect(() => migrationDown()).toThrow(/forward-only/i)
  })
})

describe.skipIf(!hasDatabase)('Doctor credential documents integration', () => {
  let pool
  let app
  let adminId
  let specializationId

  beforeAll(async () => {
    pool = getPool()
    await assertConnectedTestDatabase(pool)
    app = createApp()
  })

  beforeEach(async () => {
    await assertConnectedTestDatabase(pool)
    await pool.query(
      'TRUNCATE doctor_credential_audit_events, doctor_credential_documents, doctor_verification_reviews, doctor_verifications, doctor_specializations, doctor_profiles, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )
    const spec = await pool.query("INSERT INTO specializations (name) VALUES ('General Medicine') RETURNING id")
    specializationId = Number(spec.rows[0].id)
    const adminHash = await hashPassword('AdminPassword2026!')
    const adminRow = await pool.query(
      "INSERT INTO users (full_name, email, password_hash, role, is_enabled) VALUES ('Admin Reviewer', 'admin.cred@example.test', $1, 'admin', TRUE) RETURNING id",
      [adminHash],
    )
    adminId = adminRow.rows[0].id
  })

  afterAll(async () => {
    await pool.query(
      'TRUNCATE doctor_credential_audit_events, doctor_credential_documents, doctor_verification_reviews, doctor_verifications, doctor_specializations, doctor_profiles, specializations, user_sessions, users RESTART IDENTITY CASCADE',
    )
  })

  async function registerAndLoginDoctor(email, regNo) {
    const agent = request.agent(app)
    await agent.post('/api/auth/register/doctor').send({
      fullName: 'Dr. Synthetic',
      email,
      password: 'DoctorPassword2026!',
      qualification: 'MBBS, MD',
      registrationNumber: regNo,
      issuingAuthority: 'Test Medical Council',
      experienceYears: 5,
      specializationIds: [specializationId],
    }).expect(201)
    await agent.post('/api/auth/login').send({ email, password: 'DoctorPassword2026!' }).expect(200)
    const csrf = await getCsrf(agent)
    return { agent, csrf }
  }

  it('uploads Unicode certificates, isolates doctors, audits admin downloads, and locks documents after approval', async () => {
    const docA = await registerAndLoginDoctor('doc.a@example.test', 'REG-DOC-A-1')
    const docB = await registerAndLoginDoctor('doc.b@example.test', 'REG-DOC-B-1')

    // Rejects unsupported credential type & forged PDF signature
    await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'government_id')
      .set('X-Document-Filename', encodeURIComponent('id.pdf'))
      .set('Content-Type', 'application/pdf')
      .send(syntheticPdf)
      .expect(400)

    await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'registration_certificate')
      .set('X-Document-Filename', encodeURIComponent('fake.pdf'))
      .set('Content-Type', 'application/pdf')
      .send(Buffer.from('not-a-real-pdf'))
      .expect(415)

    // Valid Unicode PDF + PNG uploads
    const uploadRes = await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'registration_certificate')
      .set('X-Document-Filename', encodeURIComponent('डिग्री-प्रमाणपत्र.pdf'))
      .set('Content-Type', 'application/pdf')
      .send(syntheticPdf)
      .expect(201)

    const docId = uploadRes.body.document.id
    expect(uploadRes.body.document.filename).toBe('डिग्री-प्रमाणपत्र.pdf')
    expect(uploadRes.body.document.documentType).toBe('registration_certificate')

    await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'specialization_certificate')
      .set('X-Document-Filename', encodeURIComponent('spec.png'))
      .set('Content-Type', 'image/png')
      .send(syntheticPng)
      .expect(201)

    // Cross-doctor isolation
    await docB.agent.get(`/api/doctors/me/verification/documents/${docId}/download`).expect(404)
    await docB.agent.delete(`/api/doctors/me/verification/documents/${docId}`)
      .set('X-CSRF-Token', docB.csrf)
      .expect(404)

    // Admin review & protected download
    const adminAgent = request.agent(app)
    await adminAgent.post('/api/auth/login').send({
      email: 'admin.cred@example.test',
      password: 'AdminPassword2026!',
    }).expect(200)
    const adminCsrf = await getCsrf(adminAgent)

    // Admin has no access to patient medical documents
    await adminAgent.get('/api/documents/me').expect(403)

    const listRes = await adminAgent.get('/api/admin/doctor-verifications?status=pending').expect(200)
    const verA = listRes.body.items.find(item => item.registrationNumber === 'REG-DOC-A-1')
    expect(verA).toBeDefined()

    const adminDocs = await adminAgent.get(`/api/admin/doctor-verifications/${verA.id}/documents`).expect(200)
    expect(adminDocs.body.documents).toHaveLength(2)

    const adminDl = await adminAgent.get(`/api/admin/doctor-verifications/${verA.id}/documents/${docId}/download`).expect(200)
    expect(adminDl.headers['cache-control']).toBe('no-store')
    expect(adminDl.headers['x-content-type-options']).toBe('nosniff')
    expect(adminDl.headers['content-security-policy']).toContain('sandbox')
    expect(adminDl.headers['cross-origin-resource-policy']).toBe('same-origin')
    expect(adminDl.headers['content-disposition']).toContain('attachment;')
    expect(Buffer.compare(Buffer.from(adminDl.body), syntheticPdf)).toBe(0)

    const auditRows = await pool.query(
      "SELECT event_type, actor_user_id FROM doctor_credential_audit_events WHERE event_type = 'admin_download'",
    )
    expect(auditRows.rows).toHaveLength(1)
    expect(Number(auditRows.rows[0].actor_user_id)).toBe(Number(adminId))

    // Approval is blocked until degree_certificate is also uploaded
    const blockedApprove = await adminAgent.post(`/api/admin/doctor-verifications/${verA.id}/approve`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ version: verA.version })
      .expect(409)
    expect(blockedApprove.body.error.code).toBe('CREDENTIAL_DOCUMENTS_REQUIRED')

    // Upload degree_certificate; note that uploading bumps verification version,
    // so a stale admin approve with the old version fails with 409 VERIFICATION_CONFLICT.
    await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'degree_certificate')
      .set('X-Document-Filename', encodeURIComponent('degree.pdf'))
      .set('Content-Type', 'application/pdf')
      .send(syntheticPdf)
      .expect(201)

    const staleApprove = await adminAgent.post(`/api/admin/doctor-verifications/${verA.id}/approve`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ version: verA.version })
      .expect(409)
    expect(staleApprove.body.error.code).toBe('VERIFICATION_CONFLICT')

    const refreshed = await adminAgent.get(`/api/admin/doctor-verifications/${verA.id}`).expect(200)

    // Approve Doctor A with current version -> documents become locked
    await adminAgent.post(`/api/admin/doctor-verifications/${verA.id}/approve`)
      .set('X-CSRF-Token', adminCsrf)
      .send({ version: refreshed.body.verification.version })
      .expect(200)

    await docA.agent.post('/api/doctors/me/verification/documents')
      .set('X-CSRF-Token', docA.csrf)
      .set('X-Credential-Type', 'additional_qualification')
      .set('X-Document-Filename', encodeURIComponent('extra.pdf'))
      .set('Content-Type', 'application/pdf')
      .send(syntheticPdf)
      .expect(409)

    await docA.agent.delete(`/api/doctors/me/verification/documents/${docId}`)
      .set('X-CSRF-Token', docA.csrf)
      .expect(409)
  })
})
