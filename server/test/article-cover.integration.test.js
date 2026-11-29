import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import sharp from 'sharp'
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
import { createMemoryArticleCoverStorage } from '../src/storage/article-cover.storage.js'

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Article cover integration tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Article cover integration tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

async function makeSyntheticImage(format, { width = 36, height = 24, r = 30, g = 120, b = 100 } = {}) {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r, g, b },
    },
  })
  if (format === 'jpeg') return base.jpeg({ quality: 82 }).toBuffer()
  if (format === 'png') return base.png().toBuffer()
  return base.webp({ quality: 82 }).toBuffer()
}

const databaseUrl = process.env.DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('health articles cover image HTTP and PostgreSQL integration', () => {
  let basePool
  let pool
  let schema
  let app
  let coverStorage
  let repository
  let service
  let doctorId
  let otherDoctorId
  let pendingDoctorId
  let generalCategoryId

  const validBody = 'Balanced nutrition, daily walking, and timely clinical checkups support long-term cardiovascular health. '

  async function loginAgent(email) {
    const agent = request.agent(app)
    const loginRes = await agent.post('/api/auth/login').send({
      email,
      password: 'Password123!',
    })
    expect(loginRes.status).toBe(200)
    const csrfRes = await agent.get('/api/auth/csrf')
    expect(csrfRes.status).toBe(200)
    return { agent, csrfToken: csrfRes.body.csrfToken }
  }

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `article_cover_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 10,
    })

    const migrationsDir = new URL('../migrations/', import.meta.url)
    const migrationFiles = (await readdir(migrationsDir))
      .filter(file => file.endsWith('.js'))
      .sort()
    for (const file of migrationFiles) {
      const migration = await import(new URL(file, migrationsDir).href)
      await pool.query(migrationSql(migration.up))
    }

    const passwordHash = await hashPassword('Password123!')
    const insertUser = async ({ fullName, email, role, isEnabled = true }) => {
      const res = await pool.query(
        `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [fullName, email, passwordHash, role, isEnabled],
      )
      return Number(res.rows[0].id)
    }

    const adminId = await insertUser({ fullName: 'Admin Cover', email: 'admin.cover@example.test', role: 'admin' })
    await insertUser({ fullName: 'Patient Cover', email: 'patient.cover@example.test', role: 'patient' })
    doctorId = await insertUser({ fullName: 'Dr. Cover One', email: 'doctor1.cover@example.test', role: 'doctor' })
    otherDoctorId = await insertUser({ fullName: 'Dr. Cover Two', email: 'doctor2.cover@example.test', role: 'doctor' })
    pendingDoctorId = await insertUser({ fullName: 'Dr. Cover Pending', email: 'doctor.pending@example.test', role: 'doctor' })

    for (const [uid, qual, status] of [
      [doctorId, 'MBBS, MD', 'approved'],
      [otherDoctorId, 'MBBS, MS', 'approved'],
      [pendingDoctorId, 'MBBS', 'pending'],
    ]) {
      await pool.query(
        `INSERT INTO doctor_profiles (user_id, qualification)
         VALUES ($1, $2)`,
        [uid, qual],
      )
      await pool.query(
        `INSERT INTO doctor_verifications (
           doctor_id, registration_number, issuing_authority, status,
           submitted_at, reviewed_by_user_id, reviewed_at
         ) VALUES (
           $1, $2, 'NMC', $3::varchar(20),
           current_timestamp,
           CASE WHEN $3::varchar(20) = 'approved' THEN $4::bigint ELSE NULL END,
           CASE WHEN $3::varchar(20) = 'approved' THEN current_timestamp ELSE NULL END
         )`,
        [uid, `REG-${uid}`, status, adminId],
      )
    }

    const catRes = await pool.query(`SELECT id FROM article_categories WHERE slug = 'general-health'`)
    generalCategoryId = Number(catRes.rows[0].id)

    const databaseProvider = () => pool
    repository = createArticleRepository(databaseProvider)
    coverStorage = createMemoryArticleCoverStorage()
    service = createArticleService(repository, coverStorage)
    const auth = createAuthService(createAuthRepository(databaseProvider))

    app = createApp({
      articles: service,
      auth,
      sessionMiddleware: createSessionMiddleware({
        store: new session.MemoryStore(),
        secret: 'test-session-secret-that-is-at-least-32-chars',
      }),
    })
  })

  afterAll(async () => {
    await pool?.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('supports draft & rejected upload, replacement clearing omitted alt text, removal, and security headers/DTOs', async () => {
    const { agent: doc1, csrfToken: csrf1 } = await loginAgent('doctor1.cover@example.test')
    const { agent: doc2, csrfToken: csrf2 } = await loginAgent('doctor2.cover@example.test')
    const { agent: pendingDoc, csrfToken: csrfPending } = await loginAgent('doctor.pending@example.test')
    const { agent: patient, csrfToken: csrfPatient } = await loginAgent('patient.cover@example.test')

    const created = await doc1
      .post('/api/doctors/me/articles')
      .set('X-CSRF-Token', csrf1)
      .send({
        categoryId: generalCategoryId,
        language: 'en',
        title: 'Understanding Blood Pressure Readings',
        summary: 'Short guide',
        bodyMarkdown: validBody,
      })
    expect(created.status).toBe(201)
    const articleId = created.body.article.id

    const png = await makeSyntheticImage('png', { r: 10, g: 90, b: 80 })
    const webp = await makeSyntheticImage('webp', { r: 90, g: 20, b: 140 })

    // Missing CSRF -> 403
    const noCsrf = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .field('version', '1')
      .attach('cover', png, 'my-secret-filename.png')
    expect(noCsrf.status).toBe(403)

    // Wrong role (patient) & unapproved doctor -> 403
    expect((await patient.post(`/api/doctors/me/articles/${articleId}/cover`).set('X-CSRF-Token', csrfPatient).field('version', '1').attach('cover', png, 'cover.png')).status).toBe(403)
    expect((await pendingDoc.post(`/api/doctors/me/articles/${articleId}/cover`).set('X-CSRF-Token', csrfPending).field('version', '1').attach('cover', png, 'cover.png')).status).toBe(403)

    // Other doctor -> 404
    expect((await doc2.post(`/api/doctors/me/articles/${articleId}/cover`).set('X-CSRF-Token', csrf2).field('version', '1').attach('cover', png, 'cover.png')).status).toBe(404)

    // Invalid image -> 400
    const badImg = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '1')
      .attach('cover', Buffer.from('<svg></svg>'), 'evil.svg')
    expect(badImg.status).toBe(400)
    expect(badImg.body.error.code).toBe('COVER_IMAGE_UNSUPPORTED_FORMAT')

    // Valid draft upload
    const putSpy = vi.spyOn(coverStorage, 'putObject')
    const uploaded = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '1')
      .field('coverImageAlt', 'Blood pressure cuff')
      .attach('cover', png, 'original-upload-name.png')
    expect(uploaded.status).toBe(200)
    expect(uploaded.body.article).toMatchObject({
      id: articleId,
      status: 'draft',
      version: 2,
      hasCoverImage: true,
      coverImageMime: 'image/png',
      coverImageAlt: 'Blood pressure cuff',
    })
    expect(uploaded.body.article).not.toHaveProperty('coverImageKey')
    expect(uploaded.body.article).not.toHaveProperty('cover_image_key')
    const firstDraftKey = putSpy.mock.calls[0][0].key

    // Doctor retrieval returns image with no-store, nosniff, Content-Length, and no filename reflection
    const docGet = await doc1.get(`/api/doctors/me/articles/${articleId}/cover`)
    expect(docGet.status).toBe(200)
    expect(docGet.headers['content-type']).toMatch(/^image\/png/)
    expect(docGet.headers['cache-control']).toBe('no-store')
    expect(docGet.headers['x-content-type-options']).toBe('nosniff')
    expect(docGet.headers['content-disposition']).toBeUndefined()
    expect(Number(docGet.headers['content-length'])).toBe(uploaded.body.article.coverImageSizeBytes)

    // Replacement omitting coverImageAlt clears alt text to null & cleans up unreferenced old draft image
    const replaced = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '2')
      .attach('cover', webp, 'second.webp')
    expect(replaced.status).toBe(200)
    expect(replaced.body.article).toMatchObject({
      status: 'draft',
      version: 3,
      hasCoverImage: true,
      coverImageMime: 'image/webp',
      coverImageAlt: null,
    })
    expect(await coverStorage.getObject({ key: firstDraftKey })).toBeNull()
    const secondDraftKey = putSpy.mock.calls[1][0].key

    // Stale version rejected with ARTICLE_CONFLICT
    const staleRemove = await doc1
      .delete(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: 2 })
    expect(staleRemove.status).toBe(409)
    expect(staleRemove.body.error.code).toBe('ARTICLE_CONFLICT')

    // Removal clears all 4 columns and cleans up unreferenced draft object
    const removed = await doc1
      .delete(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: 3 })
    expect(removed.status).toBe(200)
    expect(removed.body.article).toMatchObject({
      status: 'draft',
      version: 4,
      hasCoverImage: false,
      coverImageMime: null,
      coverImageSizeBytes: null,
      coverImageAlt: null,
    })
    expect(await coverStorage.getObject({ key: secondDraftKey })).toBeNull()

    // Idempotent removal when no cover exists
    const idempotentRemove = await doc1
      .delete(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: 4 })
    expect(idempotentRemove.status).toBe(200)
    expect(idempotentRemove.body.article.version).toBe(4)

    // Doctor GET cover returns 404 when no cover exists
    const missingDocCover = await doc1.get(`/api/doctors/me/articles/${articleId}/cover`)
    expect(missingDocCover.status).toBe(404)
    expect(missingDocCover.headers['cache-control']).toBe('no-store')

    // Submit -> reject -> upload allowed in rejected state
    await doc1.post(`/api/doctors/me/articles/${articleId}/submit`).set('X-CSRF-Token', csrf1).send({ version: 4 })
    const { agent: admin, csrfToken: csrfAdmin } = await loginAgent('admin.cover@example.test')
    const rejected = await admin
      .post(`/api/admin/articles/${articleId}/reject`)
      .set('X-CSRF-Token', csrfAdmin)
      .send({ version: 5, reason: 'Please add a cover image.' })
    expect(rejected.status).toBe(200)

    const rejUpload = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '6')
      .field('coverImageAlt', 'Rejected draft cover')
      .attach('cover', png, 'rejected-cover.png')
    expect(rejUpload.status).toBe(200)
    expect(rejUpload.body.article.status).toBe('rejected')
    expect(rejUpload.body.article.version).toBe(7)
    expect(rejUpload.body.article.hasCoverImage).toBe(true)

    putSpy.mockRestore()
  })

  it('enforces pending_review/archived rejection, published revisions/history, concurrent edits, and public/admin visibility', async () => {
    const { agent: doc1, csrfToken: csrf1 } = await loginAgent('doctor1.cover@example.test')
    const { agent: admin, csrfToken: csrfAdmin } = await loginAgent('admin.cover@example.test')

    const created = await doc1
      .post('/api/doctors/me/articles')
      .set('X-CSRF-Token', csrf1)
      .send({
        categoryId: generalCategoryId,
        language: 'en',
        title: 'Heart Health and Daily Habits',
        summary: 'Evidence-based overview',
        bodyMarkdown: validBody,
      })
    const articleId = created.body.article.id

    const img1 = await makeSyntheticImage('jpeg', { r: 180, g: 40, b: 40 })
    const img2 = await makeSyntheticImage('png', { r: 40, g: 140, b: 180 })

    const putSpy = vi.spyOn(coverStorage, 'putObject')

    // Upload on draft (v1 -> v2) and submit (v2 -> v3, rev 1)
    const v2 = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '1')
      .field('coverImageAlt', 'First heart cover')
      .attach('cover', img1, 'heart1.jpg')
    expect(v2.status).toBe(200)
    const rev1Key = putSpy.mock.calls[0][0].key

    const submitted = await doc1
      .post(`/api/doctors/me/articles/${articleId}/submit`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: 2 })
    expect(submitted.status).toBe(200)

    // Pending review: cover mutations rejected with ARTICLE_CONFLICT, doctor GET allowed, public GET 404
    const pendingUpload = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '3')
      .attach('cover', img2, 'blocked.png')
    expect(pendingUpload.status).toBe(409)
    expect(pendingUpload.body.error.code).toBe('ARTICLE_CONFLICT')

    const pendingDelete = await doc1
      .delete(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: 3 })
    expect(pendingDelete.status).toBe(409)
    expect(pendingDelete.body.error.code).toBe('ARTICLE_CONFLICT')

    expect((await doc1.get(`/api/doctors/me/articles/${articleId}/cover`)).status).toBe(200)
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(404)

    // Approve (v3 -> v4, published_revision_number = 1)
    const approved = await admin
      .post(`/api/admin/articles/${articleId}/approve`)
      .set('X-CSRF-Token', csrfAdmin)
      .send({ version: 3 })
    expect(approved.status).toBe(200)

    // Public list/detail include hasCoverImage and no coverImageKey
    const publicList = await request(app).get('/api/articles')
    const listedItem = publicList.body.items.find(item => item.id === articleId)
    expect(listedItem.hasCoverImage).toBe(true)
    expect(listedItem).not.toHaveProperty('coverImageKey')

    const publicDetail = await request(app).get(`/api/articles/${articleId}`)
    expect(publicDetail.body.article.hasCoverImage).toBe(true)
    expect(publicDetail.body.article).not.toHaveProperty('coverImageKey')

    // Public cover retrieval returns rev 1 JPEG
    const pubCover1 = await request(app).get(`/api/articles/${articleId}/cover`)
    expect(pubCover1.status).toBe(200)
    expect(pubCover1.headers['content-type']).toMatch(/^image\/jpeg/)
    expect(pubCover1.headers['cache-control']).toBe('no-store')
    expect(pubCover1.headers['x-content-type-options']).toBe('nosniff')

    // Public query manipulation rejected (revisionNumber / storageKey)
    expect((await request(app).get(`/api/articles/${articleId}/cover?revisionNumber=1`)).status).toBe(400)
    expect((await request(app).get(`/api/articles/${articleId}/cover?storageKey=${rev1Key}`)).status).toBe(400)

    // Published cover replacement creates published_edit revision (rev 2), updates published_revision_number, retains rev 1 image
    const pubReplaced = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', '4')
      .field('coverImageAlt', 'Updated heart cover')
      .attach('cover', img2, 'heart2.png')
    expect(pubReplaced.status).toBe(200)
    expect(pubReplaced.body.article).toMatchObject({
      status: 'published',
      version: 5,
      publishedRevisionNumber: 2,
      coverImageMime: 'image/png',
      coverImageAlt: 'Updated heart cover',
    })
    expect(pubReplaced.body.article.lastEditedAfterPublishAt).toBeTruthy()
    expect(await coverStorage.getObject({ key: rev1Key })).not.toBeNull()

    // Public cover now returns rev 2 PNG
    const pubCover2 = await request(app).get(`/api/articles/${articleId}/cover`)
    expect(pubCover2.status).toBe(200)
    expect(pubCover2.headers['content-type']).toMatch(/^image\/png/)

    // Admin can retrieve current (PNG) and historical rev 1 (JPEG), and rejects invalid/missing revisionNumber
    const adminCurrent = await admin.get(`/api/admin/articles/${articleId}/cover`)
    expect(adminCurrent.status).toBe(200)
    expect(adminCurrent.headers['content-type']).toMatch(/^image\/png/)

    const adminRev1 = await admin.get(`/api/admin/articles/${articleId}/cover?revisionNumber=1`)
    expect(adminRev1.status).toBe(200)
    expect(adminRev1.headers['content-type']).toMatch(/^image\/jpeg/)

    expect((await admin.get(`/api/admin/articles/${articleId}/cover?revisionNumber=999`)).status).toBe(404)
    expect((await admin.get(`/api/admin/articles/${articleId}/cover?revisionNumber=abc`)).status).toBe(400)

    // Simultaneous cover upload and text edit at version 5: exactly one wins, stale one returns 409 ARTICLE_CONFLICT
    const img3 = await makeSyntheticImage('webp', { r: 20, g: 200, b: 80 })
    const [resA, resB] = await Promise.all([
      doc1
        .post(`/api/doctors/me/articles/${articleId}/cover`)
        .set('X-CSRF-Token', csrf1)
        .field('version', '5')
        .attach('cover', img3, 'concurrent.webp'),
      doc1
        .patch(`/api/doctors/me/articles/${articleId}`)
        .set('X-CSRF-Token', csrf1)
        .send({ version: 5, title: 'Heart Health and Concurrent Text Edit' }),
    ])
    const statuses = [resA.status, resB.status].sort((a, b) => a - b)
    expect(statuses).toEqual([200, 409])
    const loser = resA.status === 409 ? resA : resB
    expect(loser.body.error.code).toBe('ARTICLE_CONFLICT')

    // Published cover removal creates published_edit revision with null cover and public cover returns 404
    const latestArticle = (await doc1.get(`/api/doctors/me/articles/${articleId}`)).body.article
    const pubRemoved = await doc1
      .delete(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .send({ version: latestArticle.version })
    expect(pubRemoved.status).toBe(200)
    expect(pubRemoved.body.article.hasCoverImage).toBe(false)
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(404)

    // Re-add cover before archiving to verify archived + revocation + disable visibility rules
    const img4 = await makeSyntheticImage('png', { r: 50, g: 60, b: 200 })
    const readded = await doc1
      .post(`/api/doctors/me/articles/${articleId}/cover`)
      .set('X-CSRF-Token', csrf1)
      .field('version', String(pubRemoved.body.article.version))
      .attach('cover', img4, 'before-archive.png')
    expect(readded.status).toBe(200)
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(200)

    // Revoke verification -> public cover 404; restore -> 200
    await pool.query(`UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Revoked' WHERE doctor_id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(404)
    await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(200)

    // Disable account -> public cover 404; re-enable -> 200
    await pool.query(`UPDATE users SET is_enabled = FALSE WHERE id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(404)
    await pool.query(`UPDATE users SET is_enabled = TRUE WHERE id = $1`, [doctorId])
    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(200)

    // Archive -> public cover 404, doctor GET still 200, archived cover mutations rejected with 409
    const archived = await admin
      .post(`/api/admin/articles/${articleId}/archive`)
      .set('X-CSRF-Token', csrfAdmin)
      .send({ version: readded.body.article.version, reason: 'Superseded by newer guidelines.' })
    expect(archived.status).toBe(200)

    expect((await request(app).get(`/api/articles/${articleId}/cover`)).status).toBe(404)
    expect((await doc1.get(`/api/doctors/me/articles/${articleId}/cover`)).status).toBe(200)
    expect((await doc1.post(`/api/doctors/me/articles/${articleId}/cover`).set('X-CSRF-Token', csrf1).field('version', String(archived.body.article.version)).attach('cover', img4, 'nope.png')).status).toBe(409)
    expect((await doc1.delete(`/api/doctors/me/articles/${articleId}/cover`).set('X-CSRF-Token', csrf1).send({ version: archived.body.article.version })).status).toBe(409)

    // Verify moderation events include published_edit entries and revisions have no coverImageKey
    const eventsRes = await admin.get(`/api/admin/articles/${articleId}/moderation-events`)
    expect(eventsRes.status).toBe(200)
    expect(eventsRes.body.events.some(event => event.action === 'published_edit')).toBe(true)

    const revisionsRes = await admin.get(`/api/admin/articles/${articleId}/revisions`)
    expect(revisionsRes.status).toBe(200)
    for (const rev of revisionsRes.body.revisions) {
      expect(rev).not.toHaveProperty('coverImageKey')
      expect(rev).not.toHaveProperty('cover_image_key')
    }

    putSpy.mockRestore()
  })

  it('rolls back published cover mutation and cleans up new object when revision or moderation event insertion fails in PostgreSQL', async () => {
    const { agent: doc1, csrfToken: csrf1 } = await loginAgent('doctor1.cover@example.test')
    const { agent: admin, csrfToken: csrfAdmin } = await loginAgent('admin.cover@example.test')

    const created = await doc1
      .post('/api/doctors/me/articles')
      .set('X-CSRF-Token', csrf1)
      .send({
        categoryId: generalCategoryId,
        language: 'en',
        title: 'Rollback Integrity Article',
        summary: 'Summary',
        bodyMarkdown: validBody,
      })
    const articleId = created.body.article.id
    await doc1.post(`/api/doctors/me/articles/${articleId}/submit`).set('X-CSRF-Token', csrf1).send({ version: 1 })
    const approved = await admin.post(`/api/admin/articles/${articleId}/approve`).set('X-CSRF-Token', csrfAdmin).send({ version: 2 })
    expect(approved.status).toBe(200)

    const img = await makeSyntheticImage('png', { r: 100, g: 120, b: 140 })
    await pool.query(`
      CREATE OR REPLACE FUNCTION fail_cover_test_insert() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'Simulated failure in %', TG_TABLE_NAME;
      END;
      $$ LANGUAGE plpgsql;
    `)

    const putSpy = vi.spyOn(coverStorage, 'putObject')
    try {
      // 1. Fail article_revisions insert.
      await pool.query(`
        CREATE TRIGGER trg_fail_revision_insert
        BEFORE INSERT ON article_revisions
        FOR EACH ROW EXECUTE FUNCTION fail_cover_test_insert();
      `)
      const revFailRes = await doc1
        .post(`/api/doctors/me/articles/${articleId}/cover`)
        .set('X-CSRF-Token', csrf1)
        .field('version', '3')
        .attach('cover', img, 'rev-fail.png')
      expect(revFailRes.status).toBe(500)
      const revFailKey = putSpy.mock.calls[0][0].key
      expect(await coverStorage.getObject({ key: revFailKey })).toBeNull()

      const afterRevFail = await doc1.get(`/api/doctors/me/articles/${articleId}`)
      expect(afterRevFail.body.article.version).toBe(3)
      expect(afterRevFail.body.article.hasCoverImage).toBe(false)

      await pool.query(`DROP TRIGGER IF EXISTS trg_fail_revision_insert ON article_revisions`)

      // 2. Fail article_moderation_events insert.
      await pool.query(`
        CREATE TRIGGER trg_fail_event_insert
        BEFORE INSERT ON article_moderation_events
        FOR EACH ROW EXECUTE FUNCTION fail_cover_test_insert();
      `)
      const eventFailRes = await doc1
        .post(`/api/doctors/me/articles/${articleId}/cover`)
        .set('X-CSRF-Token', csrf1)
        .field('version', '3')
        .attach('cover', img, 'event-fail.png')
      expect(eventFailRes.status).toBe(500)
      const eventFailKey = putSpy.mock.calls[1][0].key
      expect(await coverStorage.getObject({ key: eventFailKey })).toBeNull()

      const afterEventFail = await doc1.get(`/api/doctors/me/articles/${articleId}`)
      expect(afterEventFail.body.article.version).toBe(3)
      expect(afterEventFail.body.article.hasCoverImage).toBe(false)
      expect(afterEventFail.body.article.publishedRevisionNumber).toBe(1)

      const revCount = await admin.get(`/api/admin/articles/${articleId}/revisions`)
      expect(revCount.body.revisions).toHaveLength(1)
      const eventCount = await admin.get(`/api/admin/articles/${articleId}/moderation-events`)
      expect(eventCount.body.events).toHaveLength(2)
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS trg_fail_revision_insert ON article_revisions`)
      await pool.query(`DROP TRIGGER IF EXISTS trg_fail_event_insert ON article_moderation_events`)
      await pool.query(`DROP FUNCTION IF EXISTS fail_cover_test_insert()`)
      putSpy.mockRestore()
    }
  })
})
