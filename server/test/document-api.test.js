import { pdfBytes, jpegBytes, pngBytes } from './helpers/document-fixtures.js'
import { gzipSync } from 'node:zlib'
import session from 'express-session'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { DocumentDataError } from '../src/data-access/document.repository.js'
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
