import { pdfBytes, jpegBytes, pngBytes } from './helpers/document-fixtures.js'
import { gzipSync } from 'node:zlib'
import session from 'express-session'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createDocumentRepository, DocumentDataError } from '../src/data-access/document.repository.js'
import { createDocumentService, sanitizeDocumentFilename } from '../src/services/document.service.js'


function createAuthedTestApp({
  user = { id: 101, fullName: 'Patient Test', email: 'patient@example.test', role: 'patient', isEnabled: true },
  repository,
} = {}) {
  let activeUser = user
  const auth = {
    async authenticate(email) {
      if (!activeUser || email !== activeUser.email) throw new Error('Invalid')
      return activeUser
    },
    async getSessionUser(id) {
      return activeUser && String(activeUser.id) === id ? activeUser : null
    },
  }
  const documents = createDocumentService(repository)
  const sessionMiddleware = session({
    secret: 'test-session-secret-with-at-least-32-chars',
    resave: false,
    saveUninitialized: false,
  })
  const app = createApp({ auth, documents, sessionMiddleware })
  return {
    app,
    setUser(nextUser) {
      activeUser = nextUser
    },
  }
}

async function authenticatedPatient(app, email = 'patient@example.test') {
  const agent = request.agent(app)
  const loginRes = await agent.post('/api/auth/login').send({ email, password: 'irrelevant-for-mock' })
  expect(loginRes.status).toBe(200)
  const csrfRes = await agent.get('/api/auth/csrf')
  expect(csrfRes.status).toBe(200)
  return { agent, csrf: csrfRes.body.csrfToken }
}

describe('appointment document consent', () => {
  const owner = { id: 101, fullName: 'Patient Test', email: 'patient@example.test', role: 'patient', isEnabled: true }
  const assigned = { id: 202, fullName: 'Doctor Test', email: 'doctor@example.test', role: 'doctor', isEnabled: true }
  const appointmentPath = '/api/appointments/42/documents'
  const file = { id: '9', filename: 'visit.pdf', mime_type: 'application/pdf', byte_size: pdfBytes.length, created_at: '2026-11-27T12:00:00.000Z' }

  function fixture({ appointment = { patient_id: '101', status: 'booked', finished_at: null }, failAudit = false } = {}) {
    let shared = false
    const query = vi.fn(async (sql, params) => {
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointment] }
      if (sql.includes('id = ANY')) {
        expect(sql).toContain('patient_id = $1')
        expect(params[0]).toBe(owner.id)
        return { rows: params[1].filter(id => id === 9 || id === 10).map(id => ({ ...file, id: String(id) })) }
      }
      if (sql.includes('INSERT INTO appointment_document_shares')) {
        return { rows: [{ shared_at: file.created_at }] }
      }
      if (failAudit && sql.includes('INSERT INTO document_audit_logs')) throw new Error('mock audit failure')
      if (sql.includes('FOR SHARE OF a')) {
        expect(sql).toContain("a.status = 'booked'")
        expect(sql).toContain('c.finished_at IS NULL')
        expect(sql).toContain('ab.doctor_id = $2')
        return { rows: params[1] === assigned.id && appointment.status === 'booked' && !appointment.finished_at
          ? [{ patient_id: owner.id }] : [] }
      }
      if (sql.includes('FROM patient_documents') && sql.includes('FOR SHARE')) {
        expect(params[1]).toBe(owner.id)
        return { rows: String(params[0]) === file.id ? [{ ...file, content: pdfBytes }] : [] }
      }
      if (sql.includes('SELECT shared_at') && sql.includes('FOR SHARE')) {
        expect(sql).toContain('revoked_at IS NULL')
        expect(params).toEqual([9, 42, owner.id])
        return shared ? { rowCount: 1, rows: [{ shared_at: file.created_at }] } : { rowCount: 0, rows: [] }
      }
      if (sql.includes('jsonb_agg')) {
        expect(sql).toContain('s.revoked_at IS NULL')
        expect(sql).toContain('d.patient_id = a.patient_id')
        expect(sql).toContain('ab.doctor_id = $2')
        expect(sql).toContain("a.status = 'booked'")
        expect(sql).toContain('c.finished_at IS NULL')
        if (params[1] !== assigned.id || appointment.status !== 'booked' || appointment.finished_at) return { rowCount: 0, rows: [] }
        return { rowCount: 1, rows: [{ documents: shared ? [file] : [] }] }
      }
      return { rows: [] }
    })
    const client = { query, release: vi.fn() }
    const repository = createDocumentRepository(() => ({ query, connect: async () => client }))
    return { repository, query, client, setShared: value => { shared = value }, appointment }
  }

  it('requires Patient role and CSRF and shares only the submitted snapshot with audit rows', async () => {
    const { repository, query } = fixture()
    const { app, setUser } = createAuthedTestApp({ user: owner, repository })
    const { agent, csrf } = await authenticatedPatient(app, owner.email)
    const send = documentIds => agent.post(`${appointmentPath}/share`).set('X-CSRF-Token', csrf).send({ documentIds })
    await agent.post(`${appointmentPath}/share`).send({ documentIds: [9] }).expect(403)
    await send([9, 9]).expect(400)
    await send([]).expect(400)
    await agent.post(`${appointmentPath}/share`).set('X-CSRF-Token', csrf).send({ all: true }).expect(400)
    expect(query).not.toHaveBeenCalled()
    const response = await send([9, 10]).expect(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body.documents.map(doc => doc.id)).toEqual([9, 10])
    expect(response.body.documents.every(doc => !Object.hasOwn(doc, 'content'))).toBe(true)
    expect(query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO document_audit_logs')).map(([, params]) => params))
      .toEqual([[101, 'patient', 'share', '9', 42], [101, 'patient', 'share', '10', 42]])
    expect(query).toHaveBeenCalledWith('COMMIT')
    query.mockClear()

    setUser(assigned)
    const doctor = await authenticatedPatient(app, assigned.email)
    await doctor.agent.post(`${appointmentPath}/share`).set('X-CSRF-Token', doctor.csrf).send({ documentIds: [9] }).expect(403)
    expect(query).not.toHaveBeenCalled()
  })

  it.each([
    [{ patient_id: '999', status: 'booked' }, [9], 404],
    [{ patient_id: '101', status: 'cancelled' }, [9], 409],
    [{ patient_id: '101', status: 'booked', finished_at: file.created_at }, [9], 409],
    [{ patient_id: '101', status: 'booked' }, [9, 999], 404],
  ])('rejects an unauthorized or ineligible batch without sharing any files', async (appointment, documentIds, status) => {
    const { repository, query } = fixture({ appointment })
    const { app } = createAuthedTestApp({ user: owner, repository })
    const { agent, csrf } = await authenticatedPatient(app, owner.email)
    await agent.post(`${appointmentPath}/share`).set('X-CSRF-Token', csrf).send({ documentIds }).expect(status)
    expect(query.mock.calls.some(([sql]) => sql.includes('INSERT INTO appointment_document_shares'))).toBe(false)
    expect(query).toHaveBeenCalledWith('ROLLBACK')
  })

  it('rolls back consent if recording the audit fails', async () => {
    const { repository, query, client } = fixture({ failAudit: true })
    await expect(repository.shareDocumentsWithAppointment({ patientId: owner.id, appointmentId: 42, documentIds: [9, 10] }))
      .rejects.toThrow('mock audit failure')
    expect(query).toHaveBeenCalledWith('ROLLBACK')
    expect(query).not.toHaveBeenCalledWith('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('lists only active shares and rechecks assignment, revocation and lifecycle on download', async () => {
    const { repository, setShared, appointment } = fixture()
    const { app, setUser } = createAuthedTestApp({ user: assigned, repository })
    const { agent } = await authenticatedPatient(app, assigned.email)
    expect((await agent.get(appointmentPath).expect(200)).body.documents).toEqual([])
    await agent.get(`${appointmentPath}/9/download`).expect(404)
    setShared(true)
    expect((await agent.get(appointmentPath).expect(200)).body.documents.map(doc => doc.id)).toEqual([9])
    const download = await agent.get(`${appointmentPath}/9/download`).expect(200)
    expect(download.headers['content-disposition']).toContain('attachment')
    expect(download.headers['cache-control']).toBe('no-store')
    await agent.get(`${appointmentPath}/999/download`).expect(404)
    setShared(false)
    await agent.get(`${appointmentPath}/9/download`).expect(404)
    setShared(true)
    appointment.finished_at = file.created_at
    await agent.get(appointmentPath).expect(404)
    await agent.get(`${appointmentPath}/9/download`).expect(404)
    appointment.finished_at = null
    setUser({ ...assigned, id: 303 })
    const other = await authenticatedPatient(app, assigned.email)
    await other.agent.get(appointmentPath).expect(404)
    await other.agent.get(`${appointmentPath}/9/download`).expect(404)
  })
})

describe('patient documents API', () => {
  it('uploads valid PDF, JPEG, PNG, and exact 2 MiB documents with sanitized filenames and no-store cache control', async () => {
    const created = []
    const repository = {
      async createForPatient(payload) {
        const row = {
          id: created.length + 1,
          filename: payload.filename,
          mime_type: payload.mimeType,
          byte_size: payload.byteSize,
          created_at: '2026-11-27T12:00:00.000Z',
        }
        created.push({ ...row, patientId: payload.patientId })
        return row
      },
    }
    const { app } = createAuthedTestApp({ repository })
    const { agent, csrf } = await authenticatedPatient(app)

    expect(sanitizeDocumentFilename('..\\..\\lab\r\n\u0000"report".pdf')).toBe('labreport.pdf')

    const exactTwoMib = Buffer.concat([pdfBytes, Buffer.alloc(2 * 1024 * 1024 - pdfBytes.length, 0x20)])
    for (const [headerName, contentType, bytes, expectedName, expectedMime] of [
      ['../../lab; "report" <1>.pdf', 'application/pdf', pdfBytes, 'lab report 1.pdf', 'application/pdf'],
      ['scan.jpg', 'image/jpeg', jpegBytes, 'scan.jpg', 'image/jpeg'],
      ['chart.png', 'image/png', pngBytes, 'chart.png', 'image/png'],
      ['exact-2mib.pdf', 'application/pdf', exactTwoMib, 'exact-2mib.pdf', 'application/pdf'],
    ]) {
      const response = await agent
        .post('/api/documents')
        .set('X-CSRF-Token', csrf)
        .set('X-Document-Filename', headerName)
        .set('Content-Type', contentType)
        .send(bytes)

      expect(response.status).toBe(201)
      expect(response.headers['cache-control']).toBe('no-store')
      expect(response.body.document).toMatchObject({
        filename: expectedName,
        mimeType: expectedMime,
        byteSize: bytes.length,
      })
      expect(response.body.document.content).toBeUndefined()
    }
  })

  it('supports percent-encoded Unicode filenames, rejects malformed encoding, and preserves extension on 120-char truncation', async () => {
    const stored = new Map()
    const repository = {
      async createForPatient(payload) {
        const row = {
          id: stored.size + 1,
          filename: payload.filename,
          mime_type: payload.mimeType,
          byte_size: payload.byteSize,
          content: payload.content,
          created_at: '2026-11-27T12:00:00.000Z',
        }
        stored.set(row.id, row)
        return row
      },
      async downloadForPatient({ documentId }) {
        return stored.get(documentId) ?? null
      },
    }
    const { app } = createAuthedTestApp({ repository })
    const { agent, csrf } = await authenticatedPatient(app)

    const unicodeName = 'मेडिकल-रिपोर्ट 2026.pdf'
    const unicodeRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', encodeURIComponent(unicodeName))
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(unicodeRes.status).toBe(201)
    expect(unicodeRes.body.document.filename).toBe(unicodeName)

    const downloadRes = await agent.get(`/api/documents/${unicodeRes.body.document.id}/download`)
    expect(downloadRes.status).toBe(200)
    expect(downloadRes.headers['content-disposition']).toBe(
      `attachment; filename="______-_______ 2026.pdf"; filename*=UTF-8''${encodeURIComponent(unicodeName)}`,
    )

    const malformedRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', '%E0%A4%A')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(malformedRes.status).toBe(400)
    expect(malformedRes.body.error.code).toBe('DOCUMENT_FILENAME_INVALID')

    const missingHeader = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(missingHeader.status).toBe(400)
    expect(missingHeader.body.error.code).toBe('DOCUMENT_FILENAME_REQUIRED')

    const onlyDots = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', '../..')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(onlyDots.status).toBe(400)
    expect(onlyDots.body.error.code).toBe('DOCUMENT_FILENAME_INVALID')

    const longName = `${'a'.repeat(130)}.pdf`
    const longRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', longName)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(longRes.status).toBe(201)
    expect(longRes.body.document.filename).toHaveLength(120)
    expect(longRes.body.document.filename.endsWith('.pdf')).toBe(true)
  })

  it('rejects empty, oversized, compressed, unsupported media types, and mismatched files before/after parsing', async () => {
    const repository = { createForPatient: vi.fn() }
    const { app } = createAuthedTestApp({ repository })
    const { agent, csrf } = await authenticatedPatient(app)

    const emptyRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'empty.pdf')
      .set('Content-Type', 'application/pdf')
      .send(Buffer.alloc(0))
    expect(emptyRes.status).toBe(400)
    expect(emptyRes.body.error.code).toBe('DOCUMENT_EMPTY')

    const oversizedRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'big.pdf')
      .set('Content-Type', 'application/pdf')
      .send(Buffer.alloc(2 * 1024 * 1024 + 1, 0x25))
    expect(oversizedRes.status).toBe(413)
    expect(oversizedRes.body.error.code).toBe('DOCUMENT_TOO_LARGE')

    const compressedRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'compressed.pdf')
      .set('Content-Type', 'application/pdf')
      .set('Content-Encoding', 'gzip')
      .send(gzipSync(pdfBytes))
    expect(compressedRes.status).toBe(415)
    expect(compressedRes.body.error.code).toBe('UNSUPPORTED_CONTENT_ENCODING')

    const jsonContentTypeRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'payload.json')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ hello: 'world' }))
    expect(jsonContentTypeRes.status).toBe(415)
    expect(jsonContentTypeRes.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE')

    const textContentTypeRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'script.txt')
      .set('Content-Type', 'text/plain')
      .send('plain text')
    expect(textContentTypeRes.status).toBe(415)
    expect(textContentTypeRes.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE')

    const unsupportedSignatureRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'unknown.bin')
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('plain text'))
    expect(unsupportedSignatureRes.status).toBe(400)
    expect(unsupportedSignatureRes.body.error.code).toBe('DOCUMENT_UNSUPPORTED_TYPE')

    const mimeMismatchRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'fake.png')
      .set('Content-Type', 'image/png')
      .send(pdfBytes)
    expect(mimeMismatchRes.status).toBe(400)
    expect(mimeMismatchRes.body.error.code).toBe('DOCUMENT_TYPE_MISMATCH')

    const extMismatchRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'disguised.png')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(extMismatchRes.status).toBe(400)
    expect(extMismatchRes.body.error.code).toBe('DOCUMENT_TYPE_MISMATCH')

    expect(repository.createForPatient).not.toHaveBeenCalled()
  })

  it('enforces auth, disabled-account check, patient role, and CSRF before JSON or raw body parsing', async () => {
    const repository = {
      listForPatient: vi.fn(async () => []),
      createForPatient: vi.fn(),
      downloadForPatient: vi.fn(),
      deleteForPatient: vi.fn(),
    }
    const { app, setUser } = createAuthedTestApp({ repository })
    expect((await request(app).get('/api/documents/me')).status).toBe(401)
    expect((await request(app).post('/api/documents').set('Content-Type', 'application/json').send('{"a":1}')).status).toBe(401)

    const { agent, csrf } = await authenticatedPatient(app)
    const missingCsrfJsonUpload = await agent
      .post('/api/documents')
      .set('X-Document-Filename', 'lab.pdf')
      .set('Content-Type', 'application/json')
      .send('{"a":1}')
    expect(missingCsrfJsonUpload.status).toBe(403)
    expect(missingCsrfJsonUpload.body.error.code).toBe('CSRF_INVALID')

    const missingCsrfDelete = await agent.delete('/api/documents/1')
    expect(missingCsrfDelete.status).toBe(403)
    expect(missingCsrfDelete.body.error.code).toBe('CSRF_INVALID')

    setUser({ id: 101, fullName: 'Disabled Patient', email: 'patient@example.test', role: 'patient', isEnabled: false })
    const disabledRes = await agent.get('/api/documents/me')
    expect(disabledRes.status).toBe(403)
    expect(disabledRes.body.error.code).toBe('ACCOUNT_DISABLED')
    expect((await agent.post('/api/documents').set('X-CSRF-Token', csrf).set('Content-Type', 'application/pdf').send(pdfBytes)).status).toBe(401)

    for (const role of ['doctor', 'admin']) {
      const roleUser = { id: 202, fullName: 'Non Patient', email: `${role}@example.test`, role, isEnabled: true }
      const { app: roleApp } = createAuthedTestApp({ user: roleUser, repository })
      const { agent: roleAgent, csrf: roleCsrf } = await authenticatedPatient(roleApp, roleUser.email)

      expect((await roleAgent.get('/api/documents/me')).status).toBe(403)
      expect((await roleAgent.get('/api/documents/1/download')).status).toBe(403)
      expect((await roleAgent.post('/api/documents').set('X-CSRF-Token', roleCsrf).set('Content-Type', 'application/pdf').send(pdfBytes)).status).toBe(403)
      expect((await roleAgent.delete('/api/documents/1').set('X-CSRF-Token', roleCsrf)).status).toBe(403)
    }

    expect(repository.createForPatient).not.toHaveBeenCalled()
    expect(repository.deleteForPatient).not.toHaveBeenCalled()
  })

  it('enforces a maximum of 4 concurrent uploads per process and releases capacity reliably on completion and errors', async () => {
    const pendingResolvers = []
    let failNext = false
    const repository = {
      createForPatient(payload) {
        if (failNext) {
          failNext = false
          return Promise.reject(new DocumentDataError('PATIENT_QUOTA_EXCEEDED'))
        }
        return new Promise(resolve => {
          pendingResolvers.push(() => resolve({
            id: pendingResolvers.length + 1,
            filename: payload.filename,
            mime_type: payload.mimeType,
            byte_size: payload.byteSize,
            created_at: '2026-11-27T12:00:00.000Z',
          }))
        })
      },
    }
    const { app } = createAuthedTestApp({ repository })
    const { agent, csrf } = await authenticatedPatient(app)

    const inFlight = Array.from({ length: 4 }, (_, index) => agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', `doc-${index}.pdf`)
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
      .then(res => res))

    await vi.waitFor(() => {
      expect(pendingResolvers).toHaveLength(4)
    })

    const fifthRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'doc-4.pdf')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(fifthRes.status).toBe(429)
    expect(fifthRes.headers['retry-after']).toBe('1')
    expect(fifthRes.body.error.code).toBe('TOO_MANY_CONCURRENT_UPLOADS')

    for (const resolveUpload of pendingResolvers) resolveUpload()
    const completed = await Promise.all(inFlight)
    expect(completed.every(res => res.status === 201)).toBe(true)

    failNext = true
    const errorRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'quota.pdf')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(errorRes.status).toBe(409)

    pendingResolvers.length = 0
    const nextUpload = agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'after-error.pdf')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
      .then(res => res)
    await vi.waitFor(() => {
      expect(pendingResolvers).toHaveLength(1)
    })
    pendingResolvers[0]()
    expect((await nextUpload).status).toBe(201)
  })

  it('validates documentId, maps quota errors, lists metadata only, and downloads with safe headers', async () => {
    const repository = {
      async createForPatient() {
        throw new DocumentDataError('DOCUMENT_COUNT_LIMIT_EXCEEDED')
      },
      async listForPatient() {
        return [{ id: 9, filename: 'visit.pdf', mime_type: 'application/pdf', byte_size: pdfBytes.length, created_at: '2026-11-27T12:00:00.000Z' }]
      },
      async downloadForPatient({ documentId }) {
        if (documentId !== 9) return null
        return { id: 9, filename: 'visit.pdf', mime_type: 'application/pdf', byte_size: pdfBytes.length, content: pdfBytes, created_at: '2026-11-27T12:00:00.000Z' }
      },
      async deleteForPatient({ documentId }) {
        return documentId === 9
      },
    }
    const { app } = createAuthedTestApp({ repository })
    const { agent, csrf } = await authenticatedPatient(app)

    expect((await agent.get('/api/documents/abc/download')).status).toBe(400)
    expect((await agent.delete('/api/documents/-1').set('X-CSRF-Token', csrf)).status).toBe(400)
    expect((await agent.delete('/api/documents/0').set('X-CSRF-Token', csrf)).status).toBe(400)

    const quotaRes = await agent
      .post('/api/documents')
      .set('X-CSRF-Token', csrf)
      .set('X-Document-Filename', 'visit.pdf')
      .set('Content-Type', 'application/pdf')
      .send(pdfBytes)
    expect(quotaRes.status).toBe(409)
    expect(quotaRes.body.error.code).toBe('DOCUMENT_COUNT_LIMIT_EXCEEDED')

    const listRes = await agent.get('/api/documents/me')
    expect(listRes.status).toBe(200)
    expect(listRes.headers['cache-control']).toBe('no-store')
    expect(listRes.body.documents).toEqual([{
      id: 9,
      filename: 'visit.pdf',
      mimeType: 'application/pdf',
      byteSize: pdfBytes.length,
      createdAt: '2026-11-27T12:00:00.000Z',
    }])

    const downloadRes = await agent.get('/api/documents/9/download')
    expect(downloadRes.status).toBe(200)
    expect(downloadRes.headers['cache-control']).toBe('no-store')
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff')
    expect(downloadRes.headers['content-disposition']).toBe('attachment; filename="visit.pdf"; filename*=UTF-8\'\'visit.pdf')
    expect(downloadRes.headers['content-security-policy']).toContain('sandbox')
    expect(downloadRes.headers['cross-origin-resource-policy']).toBe('same-origin')
    expect(downloadRes.headers['x-frame-options']).toBe('DENY')
    expect(downloadRes.headers['content-type']).toContain('application/pdf')
    expect(Buffer.compare(downloadRes.body, pdfBytes)).toBe(0)

    const missingDownload = await agent.get('/api/documents/999/download')
    expect(missingDownload.status).toBe(404)

    const deleteRes = await agent.delete('/api/documents/9').set('X-CSRF-Token', csrf)
    expect(deleteRes.status).toBe(204)

    const missingDelete = await agent.delete('/api/documents/999').set('X-CSRF-Token', csrf)
    expect(missingDelete.status).toBe(404)
  })
})
