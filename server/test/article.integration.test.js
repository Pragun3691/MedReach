import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createArticleRepository } from '../src/data-access/article.repository.js'
import { createArticleService } from '../src/services/article.service.js'

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Article integration tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Article integration tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

withDatabase('health articles PostgreSQL repository and service integration', () => {
  let basePool
  let pool
  let schema
  let repository
  let service
  let patientId
  let adminId
  let disabledAdminId
  let doctorId
  let otherDoctorId
  let pendingDoctorId
  let disabledDoctorId
  let generalCategoryId
  let heartCategoryId

  const validBody = 'Balanced nutrition, regular exercise, and clinical follow-ups support long-term health. '
  const hindiBody = 'नियमित व्यायाम, संतुलित आहार और समय पर डॉक्टरी सलाह से स्वास्थ्य बेहतर रहता है। '

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `article_service_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 10,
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

    async function createUser(fullName, email, role, isEnabled = true) {
      const result = await pool.query(
        `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
         VALUES ($1, $2, 'test-only', $3, $4)
         RETURNING id`,
        [fullName, email, role, isEnabled],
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
             submitted_at, reviewed_by_user_id, reviewed_at
           ) VALUES (
             $1, $2, 'Test Council', $3::varchar(20),
             current_timestamp,
             CASE WHEN $3::varchar(20) IN ('approved', 'rejected') THEN $4::bigint ELSE NULL END,
             CASE WHEN $3::varchar(20) IN ('approved', 'rejected') THEN current_timestamp ELSE NULL END
           )`,
          [id, `REG-${id}`, verificationStatus, adminId],
        )
      }
      return id
    }

    patientId = await createUser('Patient One', 'patient@example.test', 'patient', true)
    adminId = await createUser('Admin One', 'admin@example.test', 'admin', true)
    disabledAdminId = await createUser('Disabled Admin', 'disabled-admin@example.test', 'admin', false)
    doctorId = await createDoctor('Dr. Aditi Sharma', 'aditi@example.test', 'approved', true)
    otherDoctorId = await createDoctor('Dr. Rohan Mehta', 'rohan@example.test', 'approved', true)
    pendingDoctorId = await createDoctor('Dr. Pending Sen', 'pending@example.test', 'pending', true)
    disabledDoctorId = await createDoctor('Dr. Disabled Roy', 'disabled@example.test', 'approved', false)

    const categories = await pool.query(`SELECT id, slug FROM article_categories`)
    generalCategoryId = Number(categories.rows.find(row => row.slug === 'general-health').id)
    heartCategoryId = Number(categories.rows.find(row => row.slug === 'heart-health').id)

    repository = createArticleRepository(() => pool)
    service = createArticleService(repository)
  }, 30000)

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('enforces doctor eligibility, ownership, and admin authorization', async () => {
    await expect(service.createDraft(patientId, { title: 'Patient attempt' }))
      .rejects.toMatchObject({ status: 403, code: 'ROLE_FORBIDDEN' })
    await expect(service.createDraft(pendingDoctorId, { title: 'Pending doctor attempt' }))
      .rejects.toMatchObject({ status: 403, code: 'DOCTOR_NOT_APPROVED' })
    await expect(service.createDraft(disabledDoctorId, { title: 'Disabled doctor attempt' }))
      .rejects.toMatchObject({ status: 403, code: 'ACCOUNT_DISABLED' })

    const { article } = await service.createDraft(doctorId, {})
    expect(article.status).toBe('draft')
    expect(article.version).toBe(1)

    await expect(service.getForDoctor(otherDoctorId, article.id))
      .rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
    await expect(service.update(otherDoctorId, article.id, { version: 1, title: 'Hijack' }))
      .rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })

    await expect(service.listForAdmin(doctorId, {}))
      .rejects.toMatchObject({ status: 403, code: 'ROLE_FORBIDDEN' })
    await expect(service.listForAdmin(disabledAdminId, {}))
      .rejects.toMatchObject({ status: 403, code: 'ROLE_FORBIDDEN' })
  })

  it('runs complete lifecycle via unified update(): draft -> submit -> reject -> resubmit -> approve -> published edit -> archive', async () => {
    const { article: draft } = await service.createDraft(doctorId, {
      language: 'hi',
      title: 'हृदय स्वास्थ्य',
    })
    expect(draft.status).toBe('draft')

    await expect(service.submit(doctorId, draft.id, { version: draft.version }))
      .rejects.toThrow()

    const { article: readyDraft } = await service.update(doctorId, draft.id, {
      version: draft.version,
      categoryId: heartCategoryId,
      summary: 'दिल की देखभाल के आसान उपाय',
      bodyMarkdown: hindiBody,
    })
    expect(readyDraft.version).toBe(2)

    const { article: submitted } = await service.submit(doctorId, draft.id, { version: readyDraft.version })
    expect(submitted.status).toBe('pending_review')
    expect(submitted.version).toBe(3)

    // Pending articles cannot be edited via unified update().
    await expect(service.update(doctorId, draft.id, { version: 3, title: 'Edit pending' }))
      .rejects.toMatchObject({ status: 409, code: 'ARTICLE_CONFLICT' })
    await expect(service.getPublicById(draft.id))
      .rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })

    const { article: rejected } = await service.reject(adminId, draft.id, {
      version: submitted.version,
      reason: 'Please add preventive screening guidance.',
    })
    expect(rejected.status).toBe('rejected')
    expect(rejected.rejectionReason).toBe('Please add preventive screening guidance.')
    expect(rejected.version).toBe(4)

    const { article: corrected } = await service.update(doctorId, draft.id, {
      version: rejected.version,
      bodyMarkdown: `${hindiBody}वार्षिक जांच भी जरूरी है।`,
    })
    expect(corrected.version).toBe(5)

    const { article: resubmitted } = await service.submit(doctorId, draft.id, { version: corrected.version })
    expect(resubmitted.status).toBe('pending_review')
    expect(resubmitted.rejectionReason).toBeNull()
    expect(resubmitted.version).toBe(6)

    const { article: approved } = await service.approve(adminId, draft.id, { version: resubmitted.version })
    expect(approved.status).toBe('published')
    expect(approved.publishedRevisionNumber).toBe(2)
    expect(approved.version).toBe(7)

    const { revisions: afterApproveRevs } = await service.listRevisionsForAdmin(adminId, draft.id)
    expect(afterApproveRevs.map(r => [r.revisionNumber, r.changeType])).toEqual([
      [2, 'submitted'],
      [1, 'submitted'],
    ])

    const { article: publicView } = await service.getPublicById(draft.id)
    expect(publicView.title).toBe('हृदय स्वास्थ्य')
    expect(publicView.publishedRevisionNumber).toBe(2)
    expect(publicView).not.toHaveProperty('rejectionReason')
    expect(publicView.author).not.toHaveProperty('email')

    // Unified update() on published creates revision 3 and preserves revision 2 untouched.
    const { article: editedPublished } = await service.update(doctorId, draft.id, {
      version: approved.version,
      title: 'हृदय स्वास्थ्य — अद्यतन',
    })
    expect(editedPublished.status).toBe('published')
    expect(editedPublished.publishedRevisionNumber).toBe(3)
    expect(editedPublished.lastEditedAfterPublishAt).not.toBeNull()
    expect(editedPublished.version).toBe(8)

    const { revisions: afterEditRevs } = await service.listRevisionsForAdmin(adminId, draft.id)
    expect(afterEditRevs.find(r => r.revisionNumber === 2).title).toBe('हृदय स्वास्थ्य')
    expect(afterEditRevs.find(r => r.revisionNumber === 3).title).toBe('हृदय स्वास्थ्य — अद्यतन')

    const editedFilter = await service.listForAdmin(adminId, { editedAfterPublish: 'true' })
    expect(editedFilter.items.some(item => item.id === draft.id)).toBe(true)

    const { article: archived } = await service.archive(adminId, draft.id, {
      version: editedPublished.version,
      reason: 'Superseded by updated clinical guidelines.',
    })
    expect(archived.status).toBe('archived')
    expect(archived.archiveReason).toBe('Superseded by updated clinical guidelines.')

    // Archived articles cannot be updated or resubmitted, and are hidden publicly.
    await expect(service.update(doctorId, draft.id, { version: archived.version, title: 'Re-edit' }))
      .rejects.toMatchObject({ status: 409, code: 'ARTICLE_CONFLICT' })
    await expect(service.submit(doctorId, draft.id, { version: archived.version }))
      .rejects.toMatchObject({ status: 409, code: 'ARTICLE_CONFLICT' })
    await expect(service.getPublicById(draft.id))
      .rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })

    const { events } = await service.listModerationEventsForAdmin(adminId, draft.id)
    expect(events.map(e => [e.action, e.fromStatus, e.toStatus, e.articleVersion, e.revisionNumber])).toEqual([
      ['archived', 'published', 'archived', 9, 3],
      ['published_edit', 'published', 'published', 8, 3],
      ['approved', 'pending_review', 'published', 7, 2],
      ['submitted', 'rejected', 'pending_review', 6, 2],
      ['rejected', 'pending_review', 'rejected', 4, 1],
      ['submitted', 'draft', 'pending_review', 3, 1],
    ])
  })

  it('handles public visibility across verification revocation/reapproval, archived articles, search, and deterministic pagination', async () => {
    const { article: a1 } = await service.createDraft(doctorId, {
      categoryId: generalCategoryId,
      title: 'Pagination & Search One',
      summary: '50% _literal_ search check',
      bodyMarkdown: validBody,
    })
    const { article: s1 } = await service.submit(doctorId, a1.id, { version: a1.version })
    await service.approve(adminId, a1.id, { version: s1.version })

    const { article: a2 } = await service.createDraft(doctorId, {
      categoryId: generalCategoryId,
      title: 'Pagination Two',
      summary: 'Second published article',
      bodyMarkdown: validBody,
    })
    const { article: s2 } = await service.submit(doctorId, a2.id, { version: a2.version })
    const { article: p2 } = await service.approve(adminId, a2.id, { version: s2.version })

    const searchHits = await service.listPublic({ q: '50% _literal_', category: 'general-health', authorId: doctorId })
    expect(searchHits.total).toBe(1)
    expect(searchHits.items[0].id).toBe(a1.id)

    // Deterministic pagination (published_at DESC, id DESC)
    const page1 = await service.listPublic({ authorId: doctorId, limit: 1, offset: 0 })
    const page2 = await service.listPublic({ authorId: doctorId, limit: 1, offset: 1 })
    const page3 = await service.listPublic({ authorId: doctorId, limit: 1, offset: 2 })
    expect(page1.total).toBe(2)
    expect(page1.items[0].id).toBe(a2.id)
    expect(page2.items[0].id).toBe(a1.id)
    expect(page3.items).toHaveLength(0)

    // Archive a2 via doctor withdrawal; then test account disable/re-enable and verification revocation/reapproval.
    await service.withdraw(doctorId, a2.id, { version: p2.version })

    await pool.query(`UPDATE users SET is_enabled = FALSE WHERE id = $1`, [doctorId])
    await expect(service.getPublicById(a1.id)).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
    expect((await service.listPublic({ authorId: doctorId })).total).toBe(0)

    await pool.query(`UPDATE users SET is_enabled = TRUE WHERE id = $1`, [doctorId])
    await expect(service.getPublicById(a1.id)).resolves.toMatchObject({ article: { id: a1.id } })

    await pool.query(`UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Audit' WHERE doctor_id = $1`, [doctorId])
    await expect(service.getPublicById(a1.id)).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
    expect((await service.listPublic({ authorId: doctorId })).total).toBe(0)

    await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [doctorId])
    // a1 becomes visible again; archived a2 remains hidden even after regaining eligibility.
    await expect(service.getPublicById(a1.id)).resolves.toMatchObject({ article: { id: a1.id } })
    await expect(service.getPublicById(a2.id)).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
  })

  it('supports withdrawing a pending article back to draft, editing, and resubmitting with sequential revisions', async () => {
    const { article: draft } = await service.createDraft(doctorId, {
      categoryId: generalCategoryId,
      title: 'Pending Withdraw Flow',
      bodyMarkdown: validBody,
    })
    const { article: submitted1 } = await service.submit(doctorId, draft.id, { version: draft.version })
    expect(submitted1.status).toBe('pending_review')
    expect(submitted1.version).toBe(2)

    const { article: withdrawn } = await service.withdraw(doctorId, draft.id, { version: submitted1.version })
    expect(withdrawn.status).toBe('draft')
    expect(withdrawn.submittedAt).toBeNull()
    expect(withdrawn.version).toBe(3)

    const { article: edited } = await service.update(doctorId, draft.id, {
      version: withdrawn.version,
      title: 'Pending Withdraw Flow — Edited',
    })
    expect(edited.status).toBe('draft')
    expect(edited.version).toBe(4)

    const { article: submitted2 } = await service.submit(doctorId, draft.id, { version: edited.version })
    expect(submitted2.status).toBe('pending_review')
    expect(submitted2.version).toBe(5)

    const { revisions } = await service.listRevisionsForAdmin(adminId, draft.id)
    expect(revisions.map(r => [r.revisionNumber, r.title, r.articleVersion])).toEqual([
      [2, 'Pending Withdraw Flow — Edited', 5],
      [1, 'Pending Withdraw Flow', 2],
    ])

    const { events } = await service.listModerationEventsForAdmin(adminId, draft.id)
    expect(events.map(e => [e.action, e.fromStatus, e.toStatus, e.articleVersion, e.revisionNumber])).toEqual([
      ['submitted', 'draft', 'pending_review', 5, 2],
      ['withdrawn', 'pending_review', 'draft', 3, 1],
      ['submitted', 'draft', 'pending_review', 2, 1],
    ])
  })

  it('fails safely with REVISION_STATE_INVALID on inconsistent revision fixtures without mutating state', async () => {
    const { article: d } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Corrupt Revision Check',
      bodyMarkdown: validBody,
    })
    const { article: s } = await service.submit(otherDoctorId, d.id, { version: d.version })

    // Corrupt health_articles.title directly so it diverges from the submitted revision.
    await pool.query(`UPDATE health_articles SET title = 'Tampered Pending Title' WHERE id = $1`, [d.id])
    await expect(service.approve(adminId, d.id, { version: s.version }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })
    await expect(service.reject(adminId, d.id, { version: s.version, reason: 'Mismatch' }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })
    await expect(service.withdraw(otherDoctorId, d.id, { version: s.version }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })

    // Restore pending title and approve, then corrupt published title so published revision mismatches.
    await pool.query(`UPDATE health_articles SET title = 'Corrupt Revision Check' WHERE id = $1`, [d.id])
    const { article: pub } = await service.approve(adminId, d.id, { version: s.version })
    await pool.query(`UPDATE health_articles SET title = 'Tampered Published Title' WHERE id = $1`, [d.id])

    await expect(service.update(otherDoctorId, d.id, { version: pub.version, title: 'Next Title' }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })
    await expect(service.withdraw(otherDoctorId, d.id, { version: pub.version }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })
    await expect(service.archive(adminId, d.id, { version: pub.version, reason: 'Archive mismatch' }))
      .rejects.toMatchObject({ status: 409, code: 'REVISION_STATE_INVALID' })

    const unchanged = await service.getForAdmin(adminId, d.id)
    expect(unchanged.article.status).toBe('published')
    expect(unchanged.article.version).toBe(pub.version)
  })

  async function waitUntilBlockedBy(blockerPid, timeoutMs = 3000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const result = await pool.query(
        `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
        [blockerPid],
      )
      if (result.rows.length > 0) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    throw new Error(`Timed out waiting for a query to block on backend PID ${blockerPid}`)
  }

  async function runWithBlockingUpdate(blockingSql, blockingParams, competingOperation) {
    const blocker = await pool.connect()
    let outcomePromise
    try {
      const blockerPid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
      await blocker.query('BEGIN')
      await blocker.query(blockingSql, blockingParams)

      outcomePromise = competingOperation().then(
        value => ({ fulfilled: value }),
        reason => ({ rejected: reason }),
      )

      await waitUntilBlockedBy(blockerPid)
      await blocker.query('COMMIT')
      return await outcomePromise
    } finally {
      await blocker.query('ROLLBACK').catch(() => {})
      blocker.release()
      if (outcomePromise) await outcomePromise.catch(() => {})
    }
  }

  it('serializes concurrent doctor verification and account changes against submit, published update, and admin approve', async () => {
    // 1. Concurrent verification revocation vs doctor submit
    const { article: d1 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Verification Submit',
      bodyMarkdown: validBody,
    })
    try {
      const outcome = await runWithBlockingUpdate(
        `UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Revoked' WHERE doctor_id = $1`,
        [otherDoctorId],
        () => service.submit(otherDoctorId, d1.id, { version: d1.version }),
      )
      expect(outcome.rejected).toMatchObject({ status: 403, code: 'DOCTOR_NOT_APPROVED' })
    } finally {
      await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [otherDoctorId])
    }

    // 2. Concurrent account disablement vs published update
    const { article: d2 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Disable Published',
      bodyMarkdown: validBody,
    })
    const { article: s2 } = await service.submit(otherDoctorId, d2.id, { version: d2.version })
    const { article: p2 } = await service.approve(adminId, d2.id, { version: s2.version })

    try {
      const outcome = await runWithBlockingUpdate(
        `UPDATE users SET is_enabled = FALSE WHERE id = $1`,
        [otherDoctorId],
        () => service.update(otherDoctorId, p2.id, { version: p2.version, title: 'Blocked Edit' }),
      )
      expect(outcome.rejected).toMatchObject({ status: 403, code: 'ACCOUNT_DISABLED' })
    } finally {
      await pool.query(`UPDATE users SET is_enabled = TRUE WHERE id = $1`, [otherDoctorId])
    }

    // 3. Concurrent verification revocation vs published update
    try {
      const outcome = await runWithBlockingUpdate(
        `UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Revoked' WHERE doctor_id = $1`,
        [otherDoctorId],
        () => service.update(otherDoctorId, p2.id, { version: p2.version, title: 'Revoked Edit' }),
      )
      expect(outcome.rejected).toMatchObject({ status: 403, code: 'DOCTOR_NOT_APPROVED' })
    } finally {
      await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [otherDoctorId])
    }

    // 4. Concurrent verification revocation vs admin approve
    const { article: d3 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Verification Approve',
      bodyMarkdown: validBody,
    })
    const { article: s3 } = await service.submit(otherDoctorId, d3.id, { version: d3.version })
    try {
      const outcome = await runWithBlockingUpdate(
        `UPDATE doctor_verifications SET status = 'rejected', rejection_reason = 'Revoked' WHERE doctor_id = $1`,
        [otherDoctorId],
        () => service.approve(adminId, d3.id, { version: s3.version }),
      )
      expect(outcome.rejected).toMatchObject({ status: 409, code: 'DOCTOR_UNAVAILABLE' })
    } finally {
      await pool.query(`UPDATE doctor_verifications SET status = 'approved', rejection_reason = NULL WHERE doctor_id = $1`, [otherDoctorId])
    }
  })

  it('prevents stale versions and concurrent race conditions across approve/reject/withdraw/update', async () => {
    const { article: a1 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Review Race',
      bodyMarkdown: validBody,
    })
    const { article: s1 } = await service.submit(otherDoctorId, a1.id, { version: a1.version })
    const race1 = await Promise.allSettled([
      service.approve(adminId, a1.id, { version: s1.version }),
      service.reject(adminId, a1.id, { version: s1.version, reason: 'Concurrent reject' }),
    ])
    expect(race1.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(race1.filter(r => r.status === 'rejected' && r.reason.code === 'ARTICLE_CONFLICT')).toHaveLength(1)

    const { article: a2 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Withdraw Race',
      bodyMarkdown: validBody,
    })
    const { article: s2 } = await service.submit(otherDoctorId, a2.id, { version: a2.version })
    const race2 = await Promise.allSettled([
      service.withdraw(otherDoctorId, a2.id, { version: s2.version }),
      service.approve(adminId, a2.id, { version: s2.version }),
    ])
    expect(race2.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(race2.filter(r => r.status === 'rejected' && r.reason.code === 'ARTICLE_CONFLICT')).toHaveLength(1)

    const { article: a3 } = await service.createDraft(otherDoctorId, {
      categoryId: generalCategoryId,
      title: 'Concurrent Published Edit',
      bodyMarkdown: validBody,
    })
    const { article: s3 } = await service.submit(otherDoctorId, a3.id, { version: a3.version })
    const { article: p3 } = await service.approve(adminId, a3.id, { version: s3.version })
    const race3 = await Promise.allSettled([
      service.update(otherDoctorId, a3.id, { version: p3.version, title: 'Edit Winner One' }),
      service.update(otherDoctorId, a3.id, { version: p3.version, title: 'Edit Winner Two' }),
    ])
    expect(race3.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(race3.filter(r => r.status === 'rejected' && r.reason.code === 'ARTICLE_CONFLICT')).toHaveLength(1)
  })

  it('rejects invalid category before modifying draft state', async () => {
    const { article: draft } = await service.createDraft(doctorId, {
      categoryId: generalCategoryId,
      title: 'Pre-Write Validation Test',
      bodyMarkdown: validBody,
    })

    await expect(service.update(doctorId, draft.id, {
      version: draft.version,
      categoryId: 999999,
      title: 'Should Not Persist',
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_CATEGORY' })

    const reloaded = await service.getForDoctor(doctorId, draft.id)
    expect(reloaded.article.title).toBe('Pre-Write Validation Test')
    expect(reloaded.article.version).toBe(1)
  })

  it('rolls back article and revision writes atomically on mid-transaction failures', async () => {
    await pool.query(`
      CREATE OR REPLACE FUNCTION fail_test_insert() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'Simulated test-only failure on %', TG_TABLE_NAME;
      END;
      $$ LANGUAGE plpgsql;
    `)

    try {
      // Case 1: Failure during article_revisions insert after health_articles update on submit.
      const { article: d1 } = await service.createDraft(doctorId, {
        categoryId: generalCategoryId,
        title: 'Rollback Revision Failure',
        bodyMarkdown: validBody,
      })

      await pool.query(`
        CREATE TRIGGER test_fail_revision_insert
        BEFORE INSERT ON article_revisions
        FOR EACH ROW EXECUTE FUNCTION fail_test_insert();
      `)
      try {
        await expect(service.submit(doctorId, d1.id, { version: d1.version }))
          .rejects.toThrow('Simulated test-only failure on article_revisions')
      } finally {
        await pool.query(`DROP TRIGGER IF EXISTS test_fail_revision_insert ON article_revisions`)
      }

      const afterRevFail = await service.getForDoctor(doctorId, d1.id)
      expect(afterRevFail.article.status).toBe('draft')
      expect(afterRevFail.article.version).toBe(1)
      expect(afterRevFail.article.title).toBe('Rollback Revision Failure')
      expect((await pool.query(`SELECT COUNT(*)::int AS c FROM article_revisions WHERE article_id = $1`, [d1.id])).rows[0].c).toBe(0)
      expect((await pool.query(`SELECT COUNT(*)::int AS c FROM article_moderation_events WHERE article_id = $1`, [d1.id])).rows[0].c).toBe(0)

      // Case 2: Failure during article_moderation_events insert after article update + revision insert on published edit.
      const { article: s1 } = await service.submit(doctorId, d1.id, { version: d1.version })
      const { article: p1 } = await service.approve(adminId, d1.id, { version: s1.version })

      await pool.query(`
        CREATE TRIGGER test_fail_event_insert
        BEFORE INSERT ON article_moderation_events
        FOR EACH ROW EXECUTE FUNCTION fail_test_insert();
      `)
      try {
        await expect(service.update(doctorId, d1.id, {
          version: p1.version,
          title: 'Should Rollback Published Edit',
        })).rejects.toThrow('Simulated test-only failure on article_moderation_events')
      } finally {
        await pool.query(`DROP TRIGGER IF EXISTS test_fail_event_insert ON article_moderation_events`)
      }

      const afterEventFail = await service.getForDoctor(doctorId, d1.id)
      expect(afterEventFail.article.status).toBe('published')
      expect(afterEventFail.article.version).toBe(p1.version)
      expect(afterEventFail.article.title).toBe('Rollback Revision Failure')
      expect(afterEventFail.article.publishedRevisionNumber).toBe(1)
      expect((await pool.query(`SELECT COUNT(*)::int AS c FROM article_revisions WHERE article_id = $1`, [d1.id])).rows[0].c).toBe(1)
      expect((await pool.query(`SELECT COUNT(*)::int AS c FROM article_moderation_events WHERE article_id = $1`, [d1.id])).rows[0].c).toBe(2)
    } finally {
      await pool.query(`DROP FUNCTION IF EXISTS fail_test_insert()`)
    }
  })
})
