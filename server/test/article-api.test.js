import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import request from 'supertest'
import session from 'express-session'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import { createArticleRepository } from '../src/data-access/article.repository.js'
import { createAuthRepository } from '../src/data-access/auth.repository.js'
import { hashPassword } from '../src/security/password.js'
import { createArticleService } from '../src/services/article.service.js'
import { createAuthService } from '../src/services/auth.service.js'
import { createSessionMiddleware } from '../src/session/session.js'

describe('health articles HTTP routing and middleware (unit)', () => {
  it('mounts public, doctor, and admin routes with /categories before /:id, no-store headers, and role/CSRF guards', async () => {
    const articles = {
      listCategories: vi.fn().mockResolvedValue({ items: [{ id: 1, slug: 'general-health' }] }),
      listPublic: vi.fn().mockResolvedValue({ items: [], total: 0, limit: 10, offset: 0 }),
      getPublicById: vi.fn().mockResolvedValue({ article: { id: 1 } }),
      listForDoctor: vi.fn().mockResolvedValue({ items: [], hasMore: false }),
      createDraft: vi.fn().mockResolvedValue({ article: { id: 9, status: 'draft', version: 1 } }),
      listForAdmin: vi.fn().mockResolvedValue({ items: [], hasMore: false }),
    }
    const auth = {
      authenticate: vi.fn(),
      getSessionUser: vi.fn().mockResolvedValue({ id: 10, fullName: 'Dr. Test', role: 'doctor', isEnabled: true }),
    }
    let sessionUserId = null
    const app = createApp({
      articles,
      auth,
      sessionMiddleware: (req, _res, next) => {
        req.session = {
          userId: sessionUserId,
          csrfToken: 'a'.repeat(64),
          save: cb => cb?.(),
          destroy: cb => cb?.(),
        }
        next()
      },
    })

    const cats = await request(app).get('/api/articles/categories')
    expect(cats.status).toBe(200)
    expect(cats.headers['cache-control']).toBe('no-store')
    expect(articles.listCategories).toHaveBeenCalledOnce()
    expect(articles.getPublicById).not.toHaveBeenCalled()

    expect((await request(app).get('/api/doctors/me/articles')).status).toBe(401)

    sessionUserId = 10
    expect((await request(app).get('/api/admin/articles')).status).toBe(403)
    expect((await request(app).post('/api/doctors/me/articles').send({})).status).toBe(403)

    const created = await request(app)
      .post('/api/doctors/me/articles')
      .set('X-CSRF-Token', 'a'.repeat(64))
      .send({})
    expect(created.status).toBe(201)
    expect(created.headers['cache-control']).toBe('no-store')
    expect(articles.createDraft).toHaveBeenCalledWith(10, {})
  })

  it('maps article parser errors cleanly without logging raw bodies and forwards unrelated routes and 500s', async () => {
    const articles = {
      listPublic: vi.fn().mockRejectedValue(new Error('Sensitive internal DB failure')),
    }
    const app = createApp({
      articles,
      sessionMiddleware: (req, _res, next) => {
        req.session = { userId: null, save: cb => cb?.(), destroy: cb => cb?.() }
        next()
      },
    })

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (const path of ['/api/Articles', '/api/Doctors/Me/Articles', '/api/Admin/Articles/1/Approve']) {
        const badJson = await request(app)
          .post(path)
          .set('Content-Type', 'application/json')
          .send('{"secretBodyMarker": ')
        expect(badJson.status).toBe(400)
        expect(badJson.headers['cache-control']).toBe('no-store')
        expect(badJson.body).toEqual({
          error: { code: 'INVALID_JSON', message: 'Request body contains invalid JSON.' },
        })
        expect(JSON.stringify(badJson.body)).not.toContain('secretBodyMarker')
        expect(consoleSpy).not.toHaveBeenCalled()

        const tooLarge = await request(app)
          .post(path)
          .set('Content-Type', 'application/json')
          .send(JSON.stringify({ title: 'SecretOversizedMarker', bodyMarkdown: 'A'.repeat(1100000) }))
        expect(tooLarge.status).toBe(413)
        expect(tooLarge.headers['cache-control']).toBe('no-store')
        expect(tooLarge.body).toEqual({
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds the allowed size.' },
        })
        expect(JSON.stringify(tooLarge.body)).not.toContain('SecretOversizedMarker')
        expect(consoleSpy).not.toHaveBeenCalled()
      }

      // Unrelated and similarly prefixed routes still use existing errorHandler behavior.
      for (const unaffectedPath of ['/api/auth/login', '/api/articles-other', '/api/doctors/me/articles-extra', '/api/admin/articles-extra']) {
        const unaffectedBadJson = await request(app)
          .post(unaffectedPath)
          .set('Content-Type', 'application/json')
          .send('{"broken": ')
        expect(unaffectedBadJson.status).toBe(500)
        expect(unaffectedBadJson.body.error.code).toBe('INTERNAL_SERVER_ERROR')
      }

      // Genuine unexpected service error returns sanitized 500.
      const unexpected = await request(app).get('/api/articles')
      expect(unexpected.status).toBe(500)
      expect(unexpected.body).toEqual({
        error: { code: 'INTERNAL_SERVER_ERROR', message: 'Something went wrong' },
      })
      expect(JSON.stringify(unexpected.body)).not.toContain('Sensitive internal DB failure')
    } finally {
      consoleSpy.mockRestore()
    }
  })
})

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Article API tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Article API tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
  }
}

function migrationSql(migration) {
  const pgm = new MigrationBuilder({
    query: () => { throw new Error('Migration SQL generation must not query the database') },
    select: () => { throw new Error('Migration SQL generation must not query the database') },
  }, undefined, false, console)
  migration(pgm)
  return pgm.getSql()
}

const databaseUrl = process.env.DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('health articles HTTP API integration', () => {
  let basePool
  let pool
  let schema
  let app
  let adminId
  let doctorId
  let otherDoctorId
  let generalCategoryId
  let heartCategoryId

  const password = 'Local integration password 2026'
  const validBody = 'Balanced nutrition, regular exercise, and clinical follow-ups support long-term health. '

  async function loginAs(email) {
    const agent = request.agent(app)
    const loginResponse = await agent.post('/api/auth/login').send({ email, password })
    expect(loginResponse.status).toBe(200)
    const csrfResponse = await agent.get('/api/auth/csrf')
    expect(csrfResponse.status).toBe(200)
    return { agent, csrf: csrfResponse.body.csrfToken }
  }

  async function snapshotArticleCounts(articleId) {
    const a = await pool.query(`SELECT status, version FROM health_articles WHERE id = $1`, [articleId])
    const r = await pool.query(`SELECT COUNT(*)::int AS c FROM article_revisions WHERE article_id = $1`, [articleId])
    const e = await pool.query(`SELECT COUNT(*)::int AS c FROM article_moderation_events WHERE article_id = $1`, [articleId])
    return {
      status: a.rows[0]?.status ?? null,
      version: a.rows[0]?.version ?? null,
      revisions: r.rows[0].c,
      events: e.rows[0].c,
    }
  }

  async function expectCsrfMatrixRejected(actor, otherSession, method, path, body, articleId = null) {
    const before = articleId ? await snapshotArticleCounts(articleId) : null

    for (const token of [undefined, 'invalid-csrf-token', otherSession.csrf]) {
      const req = actor.agent[method](path)
      if (token !== undefined) req.set('X-CSRF-Token', token)
      const res = await req.send(body)
      expect(res.status).toBe(403)
      expect(res.body.error.code).toBe('CSRF_INVALID')
    }

    if (articleId) {
      expect(await snapshotArticleCounts(articleId)).toEqual(before)
    }
  }

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `article_api_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 8,
      statement_timeout: 5000,
    })

    const migrationsDirectory = new URL('../migrations/', import.meta.url)
    const files = (await readdir(migrationsDirectory))
      .filter(file => file.endsWith('.js'))
      .sort()

    for (const file of files) {
      const migration = await import(new URL(file, migrationsDirectory))
      await pool.query(migrationSql(migration.up))
    }

    await pool.query(`INSERT INTO specializations (id, name) VALUES (1, 'General Medicine'), (2, 'Cardiology')`)
    const passwordHash = await hashPassword(password)

    async function createUser(fullName, email, role, isEnabled = true) {
      const result = await pool.query(
        `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [fullName, email, passwordHash, role, isEnabled],
      )
      return Number(result.rows[0].id)
    }

    async function createDoctor(fullName, email, verificationStatus, isEnabled = true) {
      const id = await createUser(fullName, email, 'doctor', isEnabled)
      await pool.query(`INSERT INTO doctor_profiles (user_id, qualification) VALUES ($1, 'MBBS, MD')`, [id])
      await pool.query(`INSERT INTO doctor_specializations (doctor_id, specialization_id) VALUES ($1, 1)`, [id])
      if (verificationStatus) {
        await pool.query(
          `INSERT INTO doctor_verifications (
             doctor_id, registration_number, issuing_authority, status,
             rejection_reason, submitted_at, reviewed_by_user_id, reviewed_at
           ) VALUES (
             $1, $2, 'Test Council', $3::varchar(20),
             CASE WHEN $3::varchar(20) = 'rejected' THEN 'Test rejection reason' ELSE NULL END,
             current_timestamp,
             CASE WHEN $3::varchar(20) IN ('approved', 'rejected') THEN $4::bigint ELSE NULL END,
             CASE WHEN $3::varchar(20) IN ('approved', 'rejected') THEN current_timestamp ELSE NULL END
           )`,
          [id, `REG-${id}`, verificationStatus, adminId],
        )
      }
      return id
    }

    await createUser('Patient API', 'patient@example.test', 'patient', true)
    adminId = await createUser('Admin API', 'admin@example.test', 'admin', true)
    await createUser('Disabled Admin', 'disabled-admin@example.test', 'admin', false)
    doctorId = await createDoctor('Dr. Aditi Sharma', 'doctor@example.test', 'approved', true)
    otherDoctorId = await createDoctor('Dr. Rohan Mehta', 'other-doctor@example.test', 'approved', true)
    await createDoctor('Dr. Pending Sen', 'pending-doctor@example.test', 'pending', true)
    await createDoctor('Dr. Rejected Das', 'rejected-doctor@example.test', 'rejected', true)
    await createDoctor('Dr. Missing Ver', 'missing-doctor@example.test', null, true)
    await createDoctor('Dr. Disabled Roy', 'disabled-doctor@example.test', 'approved', false)

    const categories = await pool.query(`SELECT id, slug FROM article_categories`)
    generalCategoryId = Number(categories.rows.find(row => row.slug === 'general-health').id)
    heartCategoryId = Number(categories.rows.find(row => row.slug === 'heart-health').id)

    const provider = () => pool
    app = createApp({
      sessionMiddleware: createSessionMiddleware({ store: new session.MemoryStore() }),
      auth: createAuthService(createAuthRepository(provider)),
      articles: createArticleService(createArticleRepository(provider)),
    })
  }, 30000)

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('serves public categories before :id and enforces authentication, role, and eligibility checks', async () => {
    const cats = await request(app).get('/api/articles/categories')
    expect(cats.status).toBe(200)
    expect(cats.headers['cache-control']).toBe('no-store')
    expect(cats.body.items).toHaveLength(10)

    expect((await request(app).get('/api/doctors/me/articles')).status).toBe(401)
    expect((await request(app).get('/api/admin/articles')).status).toBe(401)

    const patient = await loginAs('patient@example.test')
    const doctor = await loginAs('doctor@example.test')
    const admin = await loginAs('admin@example.test')
    const pendingDoctor = await loginAs('pending-doctor@example.test')
    const rejectedDoctor = await loginAs('rejected-doctor@example.test')
    const missingDoctor = await loginAs('missing-doctor@example.test')

    expect((await patient.agent.get('/api/doctors/me/articles')).status).toBe(403)
    expect((await patient.agent.get('/api/admin/articles')).status).toBe(403)
    expect((await doctor.agent.get('/api/admin/articles')).status).toBe(403)
    expect((await admin.agent.get('/api/doctors/me/articles')).status).toBe(403)

    for (const unapproved of [pendingDoctor, rejectedDoctor, missingDoctor]) {
      const response = await unapproved.agent.post('/api/doctors/me/articles')
        .set('X-CSRF-Token', unapproved.csrf)
        .send({})
      expect(response.status).toBe(403)
      expect(response.body.error.code).toBe('DOCTOR_NOT_APPROVED')
    }

    await expect(request(app).post('/api/auth/login').send({ email: 'disabled-doctor@example.test', password }))
      .resolves.toMatchObject({ status: 403 })
    await expect(request(app).post('/api/auth/login').send({ email: 'disabled-admin@example.test', password }))
      .resolves.toMatchObject({ status: 403 })

    const tempDoctor = await loginAs('other-doctor@example.test')
    await pool.query(`UPDATE users SET is_enabled = FALSE WHERE id = $1`, [otherDoctorId])
    const revokedRes = await tempDoctor.agent.get('/api/doctors/me/articles')
    expect(revokedRes.status).toBe(403)
    expect(revokedRes.body.error.code).toBe('ACCOUNT_DISABLED')
    await pool.query(`UPDATE users SET is_enabled = TRUE WHERE id = $1`, [otherDoctorId])
  })

  it('enforces CSRF protection on all 7 mutation routes without mutating article state', async () => {
    const doctor = await loginAs('doctor@example.test')
    const otherDoctor = await loginAs('other-doctor@example.test')
    const admin = await loginAs('admin@example.test')

    // 1. POST /api/doctors/me/articles
    const countBeforeCreate = (await pool.query(`SELECT COUNT(*)::int AS c FROM health_articles`)).rows[0].c
    await expectCsrfMatrixRejected(doctor, otherDoctor, 'post', '/api/doctors/me/articles', {})
    expect((await pool.query(`SELECT COUNT(*)::int AS c FROM health_articles`)).rows[0].c).toBe(countBeforeCreate)

    const created = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .send({ categoryId: generalCategoryId, title: 'CSRF Matrix Article', bodyMarkdown: validBody })
    expect(created.status).toBe(201)
    const id = created.body.article.id

    // 2. PATCH /api/doctors/me/articles/:id
    await expectCsrfMatrixRejected(doctor, otherDoctor, 'patch', `/api/doctors/me/articles/${id}`, { version: 1, title: 'Blocked' }, id)
    // 3. POST /api/doctors/me/articles/:id/submit
    await expectCsrfMatrixRejected(doctor, otherDoctor, 'post', `/api/doctors/me/articles/${id}/submit`, { version: 1 }, id)
    expect((await doctor.agent.post(`/api/doctors/me/articles/${id}/submit`).set('X-CSRF-Token', doctor.csrf).send({ version: 1 })).status).toBe(200)

    // 4. POST /api/doctors/me/articles/:id/withdraw (pending)
    await expectCsrfMatrixRejected(doctor, otherDoctor, 'post', `/api/doctors/me/articles/${id}/withdraw`, { version: 2 }, id)

    // 5. POST /api/admin/articles/:id/reject
    await expectCsrfMatrixRejected(admin, doctor, 'post', `/api/admin/articles/${id}/reject`, { version: 2, reason: 'Blocked' }, id)

    // 6. POST /api/admin/articles/:id/approve
    await expectCsrfMatrixRejected(admin, doctor, 'post', `/api/admin/articles/${id}/approve`, { version: 2 }, id)
    expect((await admin.agent.post(`/api/admin/articles/${id}/approve`).set('X-CSRF-Token', admin.csrf).send({ version: 2 })).status).toBe(200)

    // 7. POST /api/admin/articles/:id/archive
    await expectCsrfMatrixRejected(admin, doctor, 'post', `/api/admin/articles/${id}/archive`, { version: 3, reason: 'Blocked' }, id)
    expect((await admin.agent.post(`/api/admin/articles/${id}/archive`).set('X-CSRF-Token', admin.csrf).send({ version: 3, reason: 'Valid archive' })).status).toBe(200)
  })

  it('executes full HTTP lifecycle, doctor listing/detail, published withdrawal, public isolation, and history endpoints', async () => {
    const doctor = await loginAs('doctor@example.test')
    const otherDoctor = await loginAs('other-doctor@example.test')
    const admin = await loginAs('admin@example.test')

    // Create incomplete draft -> 201
    const draftRes = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .send({ language: 'hi', title: 'दिल की देखभाल' })
    expect(draftRes.status).toBe(201)
    const id = draftRes.body.article.id

    // Incomplete draft submission -> 400 VALIDATION_ERROR
    const incompleteSubmit = await doctor.agent.post(`/api/doctors/me/articles/${id}/submit`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 1 })
    expect(incompleteSubmit.status).toBe(400)
    expect(incompleteSubmit.body.error.code).toBe('VALIDATION_ERROR')

    // Doctor own listing & detail (no-store + ownership isolation)
    const ownList = await doctor.agent.get('/api/doctors/me/articles?status=draft')
    expect(ownList.status).toBe(200)
    expect(ownList.headers['cache-control']).toBe('no-store')
    expect(ownList.body.items.some(item => item.id === id)).toBe(true)

    const ownDetail = await doctor.agent.get(`/api/doctors/me/articles/${id}`)
    expect(ownDetail.status).toBe(200)
    expect(ownDetail.headers['cache-control']).toBe('no-store')
    expect(ownDetail.body.article.id).toBe(id)

    expect((await otherDoctor.agent.get(`/api/doctors/me/articles/${id}`)).status).toBe(404)
    expect((await otherDoctor.agent.patch(`/api/doctors/me/articles/${id}`)
      .set('X-CSRF-Token', otherDoctor.csrf)
      .send({ version: 1, title: 'Hijack' })).status).toBe(404)
    expect(await snapshotArticleCounts(id)).toEqual({ status: 'draft', version: 1, revisions: 0, events: 0 })
    expect((await request(app).get(`/api/articles/${id}`)).status).toBe(404)

    // Complete draft, submit, withdraw pending, resubmit
    expect((await doctor.agent.patch(`/api/doctors/me/articles/${id}`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({
        version: 1,
        categoryId: heartCategoryId,
        summary: 'हृदय स्वास्थ्य मार्गदर्शन',
        bodyMarkdown: 'नियमित व्यायाम और संतुलित आहार '.repeat(5),
      })).status).toBe(200)

    expect((await doctor.agent.post(`/api/doctors/me/articles/${id}/submit`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 2 })).status).toBe(200)

    // Pending article editing rejected -> 409
    expect((await doctor.agent.patch(`/api/doctors/me/articles/${id}`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 3, title: 'Cannot edit pending' })).status).toBe(409)

    expect((await doctor.agent.post(`/api/doctors/me/articles/${id}/withdraw`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 3 })).status).toBe(200)

    expect((await doctor.agent.post(`/api/doctors/me/articles/${id}/submit`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 4 })).status).toBe(200)

    // Reject (missing reason -> 400, valid reason -> 200), resubmit, approve
    expect((await admin.agent.post(`/api/admin/articles/${id}/reject`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ version: 5, reason: '   ' })).status).toBe(400)

    expect((await admin.agent.post(`/api/admin/articles/${id}/reject`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ version: 5, reason: 'Add preventive checkup note.' })).status).toBe(200)

    expect((await doctor.agent.post(`/api/doctors/me/articles/${id}/submit`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 6 })).status).toBe(200)

    expect((await admin.agent.post(`/api/admin/articles/${id}/approve`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ version: 5 })).status).toBe(409)

    expect((await admin.agent.post(`/api/admin/articles/${id}/approve`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ version: 7 })).status).toBe(200)

    // Public list & detail
    const publicList = await request(app).get('/api/articles?category=heart-health&language=hi&limit=10&offset=0')
    expect(publicList.status).toBe(200)
    expect(publicList.headers['cache-control']).toBe('no-store')
    expect(publicList.body.items.some(item => item.id === id)).toBe(true)

    const publicDetail = await request(app).get(`/api/articles/${id}`)
    expect(publicDetail.status).toBe(200)
    expect(publicDetail.body.article.author.id).toBe(doctorId)
    expect(publicDetail.body.article.author).not.toHaveProperty('email')

    // Published edit & Admin oversight/history
    expect((await doctor.agent.patch(`/api/doctors/me/articles/${id}`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 8, title: 'दिल की देखभाल — अद्यतन' })).status).toBe(200)

    const adminList = await admin.agent.get('/api/admin/articles?editedAfterPublish=true')
    expect(adminList.status).toBe(200)
    expect(adminList.body.items.some(item => item.id === id)).toBe(true)

    const adminDetail = await admin.agent.get(`/api/admin/articles/${id}`)
    expect(adminDetail.status).toBe(200)
    expect(adminDetail.headers['cache-control']).toBe('no-store')

    expect((await admin.agent.get(`/api/admin/articles/${id}/revisions`)).body.revisions.length).toBeGreaterThanOrEqual(4)
    expect((await admin.agent.get(`/api/admin/articles/${id}/moderation-events`)).body.events.length).toBeGreaterThanOrEqual(6)

    // Author eligibility loss hides public article; restoring brings it back
    await pool.query(`UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Audit' WHERE doctor_id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${id}`)).status).toBe(404)
    await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${id}`)).status).toBe(200)

    // Missing archive reason -> 400; doctor published withdrawal -> archived -> 404 publicly
    expect((await admin.agent.post(`/api/admin/articles/${id}/archive`)
      .set('X-CSRF-Token', admin.csrf)
      .send({ version: 9 })).status).toBe(400)

    const withdrawPublished = await doctor.agent.post(`/api/doctors/me/articles/${id}/withdraw`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 9 })
    expect(withdrawPublished.status).toBe(200)
    expect(withdrawPublished.body.article.status).toBe('archived')
    expect((await request(app).get(`/api/articles/${id}`)).status).toBe(404)

    // Archived article editing rejected -> 409
    expect((await doctor.agent.patch(`/api/doctors/me/articles/${id}`)
      .set('X-CSRF-Token', doctor.csrf)
      .send({ version: 10, title: 'Cannot edit archived' })).status).toBe(409)
  })

  it('validates IDs, repeated queries, mass assignment, 50k/50001 Unicode boundaries, escaped supplementary JSON, and parser errors', async () => {
    const doctor = await loginAs('doctor@example.test')

    expect((await request(app).get('/api/articles/abc')).status).toBe(400)
    expect((await request(app).get('/api/articles/0')).status).toBe(400)
    expect((await request(app).get('/api/articles?limit=5&limit=10')).status).toBe(400)

    const massAssign = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .send({ title: 'Attempt', status: 'published', authorDoctorId: otherDoctorId })
    expect(massAssign.status).toBe(400)
    expect(massAssign.body.error.code).toBe('VALIDATION_ERROR')

    // Exactly 50,000 Unicode codepoints accepted
    const maxUnicodeBody = `${'अ'.repeat(49990)}${'🩺'.repeat(10)}`
    expect([...maxUnicodeBody]).toHaveLength(50000)
    const exactMaxRes = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .send({ categoryId: generalCategoryId, language: 'hi', title: 'अधिकतम लंबाई परीक्षण', bodyMarkdown: maxUnicodeBody })
    expect(exactMaxRes.status).toBe(201)

    // 50,001 codepoints rejected with 400 VALIDATION_ERROR
    const overMaxRes = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .send({ categoryId: generalCategoryId, language: 'hi', title: 'अधिकतम लंबाई से अधिक', bodyMarkdown: `${maxUnicodeBody}अ` })
    expect(overMaxRes.status).toBe(400)
    expect(overMaxRes.body.error.code).toBe('VALIDATION_ERROR')

    // 50,000 supplementary-plane codepoints represented via JSON Unicode escapes (within 1MB JSON limit)
    const escapedSupplementaryPayload = `{"categoryId":${generalCategoryId},"language":"en","title":"Escaped Unicode Boundary","bodyMarkdown":"${'\\uD83E\\uDE7A'.repeat(50000)}"}`
    const escapedRes = await doctor.agent.post('/api/doctors/me/articles')
      .set('X-CSRF-Token', doctor.csrf)
      .set('Content-Type', 'application/json')
      .send(escapedSupplementaryPayload)
    expect(escapedRes.status).toBe(201)

    // Parser errors on article routes return exact codes, no-store, and do not log raw bodies
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const badJson = await doctor.agent.post('/api/doctors/me/articles')
        .set('X-CSRF-Token', doctor.csrf)
        .set('Content-Type', 'application/json')
        .send('{"secretDraftText": ')
      expect(badJson.status).toBe(400)
      expect(badJson.headers['cache-control']).toBe('no-store')
      expect(badJson.body.error.code).toBe('INVALID_JSON')
      expect(JSON.stringify(badJson.body)).not.toContain('secretDraftText')
      expect(consoleSpy).not.toHaveBeenCalled()

      const oversized = await doctor.agent.post('/api/doctors/me/articles')
        .set('X-CSRF-Token', doctor.csrf)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ title: 'SecretTooBigMarker', bodyMarkdown: 'A'.repeat(1100000) }))
      expect(oversized.status).toBe(413)
      expect(oversized.headers['cache-control']).toBe('no-store')
      expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE')
      expect(JSON.stringify(oversized.body)).not.toContain('SecretTooBigMarker')
      expect(consoleSpy).not.toHaveBeenCalled()
    } finally {
      consoleSpy.mockRestore()
    }
  })
})
