import { assertSafeTestDatabaseUrl as assertSharedTestTarget, assertConnectedTestDatabase } from '../src/config/test-database.js'
import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createArticleRepository } from '../src/data-access/article.repository.js'
import {
  DEMO_ADMIN_EMAIL,
  DEMO_DOCTOR_EMAIL,
  NON_LOGIN_SEED_HASH,
  assertLiveLocalDevDatabase,
  assertLocalDevDatabaseConfig,
  ensureSyntheticAccounts,
  loadDemoCoverBuffer,
  refreshHealthHubDemoCovers,
  seedHealthHubDemo,
} from '../src/seed/health-hub-demo-seed.js'
import { createArticleService } from '../src/services/article.service.js'
import { createMemoryArticleCoverStorage } from '../src/storage/article-cover.storage.js'
import { createPublicDoctorRepository } from '../src/data-access/public-doctor.repository.js'

const tinyPngBuffer = await sharp({
  create: {
    width: 16,
    height: 16,
    channels: 3,
    background: { r: 15, g: 39, b: 71 },
  },
}).png().toBuffer()

function assertSafeTestDatabaseUrl(connectionString) {
  assertSharedTestTarget(connectionString)
  const target = new URL(connectionString)
  if (target.search || target.hash) throw new Error('Test URL overrides and fragments are prohibited')
}

function migrationSql(migration) {
  const pgm = new MigrationBuilder({
    query: () => { throw new Error('Migration SQL generation must not query the database') },
    select: () => { throw new Error('Migration SQL generation must not query the database') },
  }, undefined, false, console)
  migration(pgm)
  return pgm.getSql()
}

describe('health hub demo seed database destination guards', () => {
  it('accepts explicit development config targeting local medreach_dev with DATABASE_SSL=false', () => {
    expect(() => assertLocalDevDatabaseConfig({
      NODE_ENV: 'development',
      DATABASE_SSL: 'false',
      DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev',
    })).not.toThrow()

    expect(() => assertLocalDevDatabaseConfig({
      NODE_ENV: 'development',
      DATABASE_SSL: 'false',
      DATABASE_URL: 'postgres://user:secret@localhost:5432/medreach_dev',
    })).not.toThrow()
  })

  it('rejects production, non-development NODE_ENV, SSL enabled, and unsafe database destinations without leaking credentials', () => {
    const invalidConfigs = [
      { NODE_ENV: 'production', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev' },
      { NODE_ENV: 'test', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev' },
      { DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev' },
      { NODE_ENV: 'development', DATABASE_SSL: 'true', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_test' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@neon.example.com:5432/medreach_dev' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5433/medreach_dev' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev?sslmode=disable' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'postgresql://user:secret@127.0.0.1:5432/medreach_dev#frag' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'http://127.0.0.1:5432/medreach_dev' },
      { NODE_ENV: 'development', DATABASE_SSL: 'false', DATABASE_URL: 'not-a-url' },
    ]

    for (const cfg of invalidConfigs) {
      let caught = null
      try {
        assertLocalDevDatabaseConfig(cfg)
      } catch (err) {
        caught = err
      }
      expect(caught).toBeInstanceOf(Error)
      expect(caught.message).not.toContain('secret')
      expect(caught.message).not.toContain('user:')
    }
  })

  it('verifies live current_database() equals medreach_dev before writes', async () => {
    await expect(
      assertLiveLocalDevDatabase({ query: async () => ({ rows: [{ db_name: 'medreach_test' }] }) }),
    ).rejects.toThrow('expected medreach_dev')

    await expect(
      assertLiveLocalDevDatabase({ query: async () => ({ rows: [{ db_name: 'medreach_dev' }] }) }),
    ).resolves.toBeUndefined()
  })

  it('destroys dedicated lock connection if pg_advisory_unlock fails or returns false, and returns it when released', async () => {
    const createMockPool = unlockImpl => {
      const releases = []
      let connectCount = 0
      const lockClient = {
        query: async sql => {
          if (sql.includes('pg_advisory_lock')) return { rows: [] }
          if (sql.includes('pg_advisory_unlock')) return unlockImpl()
          throw new Error(`Unexpected lockClient query: ${sql}`)
        },
        release: destroy => {
          releases.push(destroy)
        },
      }
      const accountClient = {
        query: async sql => {
          if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
          throw new Error('Simulated seed failure after lock acquisition')
        },
        release: () => {},
      }
      const mockPool = {
        connect: async () => {
          connectCount += 1
          return connectCount === 1 ? lockClient : accountClient
        },
      }
      return { mockPool, releases }
    }

    const falseUnlock = createMockPool(async () => ({ rows: [{ released: false }] }))
    await expect(
      seedHealthHubDemo({ pool: falseUnlock.mockPool, articleService: {}, assertTargetDatabase: async () => {} }),
    ).rejects.toThrow('Simulated seed failure')
    expect(falseUnlock.releases).toEqual([true])

    const throwingUnlock = createMockPool(async () => {
      throw new Error('Unlock failed')
    })
    await expect(
      seedHealthHubDemo({ pool: throwingUnlock.mockPool, articleService: {}, assertTargetDatabase: async () => {} }),
    ).rejects.toThrow('Simulated seed failure')
    expect(throwingUnlock.releases).toEqual([true])

    const cleanUnlock = createMockPool(async () => ({ rows: [{ released: true }] }))
    await expect(
      seedHealthHubDemo({ pool: cleanUnlock.mockPool, articleService: {}, assertTargetDatabase: async () => {} }),
    ).rejects.toThrow('Simulated seed failure')
    expect(cleanUnlock.releases).toEqual([false])
  })
})

const databaseUrl = process.env.TEST_DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('health hub demo seed PostgreSQL integration', () => {
  let basePool
  let pool
  let schema
  let repository
  let service
  let coverStorage
  let genuineDoctorId
  let unrelatedAdminId

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    await assertConnectedTestDatabase(basePool)
    schema = `demo_seed_${randomUUID().replaceAll('-', '')}`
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
      const sql = migrationSql(migration.up)
      if (sql.trim()) {
        await pool.query(sql)
      }
    }

    repository = createArticleRepository(() => pool)
    coverStorage = createMemoryArticleCoverStorage()
    service = createArticleService(repository, coverStorage)

    const adminInsert = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
       VALUES ('Unrelated Admin', 'unrelated.admin@example.test', $1, 'admin', true)
       RETURNING id`,
      [NON_LOGIN_SEED_HASH],
    )
    unrelatedAdminId = Number(adminInsert.rows[0].id)

    const doctorInsert = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
       VALUES ('Dr. Genuine Author', 'genuine.author@example.test', $1, 'doctor', true)
       RETURNING id`,
      [NON_LOGIN_SEED_HASH],
    )
    genuineDoctorId = Number(doctorInsert.rows[0].id)

    await pool.query(
      `INSERT INTO doctor_profiles (
         user_id, qualification, experience_years, bio, clinic_name,
         clinic_city, clinic_district, default_fee
       )
       VALUES ($1, 'MBBS, MD', 8, 'Clinician', 'Care Clinic', 'Bengaluru', 'Bengaluru Urban', 500)`,
      [genuineDoctorId],
    )
    await pool.query(
      `INSERT INTO doctor_verifications (
         doctor_id, registration_number, issuing_authority, status, reviewed_by_user_id, reviewed_at
       )
       VALUES ($1, 'KA-GEN-001', 'KMC', 'approved', $2, current_timestamp)`,
      [genuineDoctorId, unrelatedAdminId],
    )
  })

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('seeds idempotently, exposes safe isDemoAuthor DTO, and keeps synthetic doctor free of availability/appointments', async () => {
    const first = await seedHealthHubDemo({
      pool,
      articleService: service,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })
    expect(first.createdCount).toBe(10)
    expect(first.skippedCount).toBe(0)

    const second = await seedHealthHubDemo({
      pool,
      articleService: service,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })
    expect(second.createdCount).toBe(0)
    expect(second.recoveredCount).toBe(0)
    expect(second.skippedCount).toBe(10)

    const demoDoctorRow = await pool.query('SELECT id FROM users WHERE email = $1', [DEMO_DOCTOR_EMAIL])
    const demoDoctorId = Number(demoDoctorRow.rows[0].id)
    expect(await createPublicDoctorRepository(() => pool).findById(demoDoctorId)).toBeNull()
    expect(await createPublicDoctorRepository(() => pool).findSlotsByDate(demoDoctorId, '2099-01-01')).toEqual([])
    const blockCount = await pool.query('SELECT COUNT(*)::int AS count FROM availability_blocks WHERE doctor_id = $1', [demoDoctorId])
    expect(blockCount.rows[0].count).toBe(0)

    // Genuine doctor article vs demo article public DTO check
    const { article: genuineDraft } = await service.createDraft(genuineDoctorId, {
      categoryId: 1,
      language: 'en',
      title: 'Genuine Clinical Article',
      summary: 'Written by a genuine verified clinician for testing.',
      bodyMarkdown: 'Clinical guidance paragraph with at least fifty non-whitespace characters.',
    })
    const { article: genuineSub } = await service.submit(genuineDoctorId, genuineDraft.id, { version: genuineDraft.version })
    const { article: genuinePub } = await service.approve(unrelatedAdminId, genuineSub.id, { version: genuineSub.version })

    const publicList = await service.listPublic({ limit: 20 })
    const demoItem = publicList.items.find(a => a.title === 'Understanding Type 2 Diabetes')
    const genuineItem = publicList.items.find(a => a.id === genuinePub.id)

    expect(demoItem.author.isDemoAuthor).toBe(true)
    expect(demoItem.author.email).toBeUndefined()
    expect(demoItem.author.passwordHash).toBeUndefined()

    expect(genuineItem.author.isDemoAuthor).toBe(false)
    expect(genuineItem.author.email).toBeUndefined()

    const demoDetail = await service.getPublicById(demoItem.id)
    expect(demoDetail.article.author.isDemoAuthor).toBe(true)
    expect(demoDetail.article.author.email).toBeUndefined()
  })

  it('recovers interrupted draft/pending_review articles and preserves modified, rejected, and archived articles', async () => {
    const { doctorId, adminId } = await ensureSyntheticAccounts(pool)

    const customArticles = [
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Interrupted Draft Without Cover',
        summary: 'Demo educational summary: Draft without cover.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Interrupted Draft With Cover',
        summary: 'Demo educational summary: Draft with cover.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Interrupted Pending Review',
        summary: 'Demo educational summary: Pending review.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Modified Demo Draft',
        summary: 'Demo educational summary: Original summary.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Rejected Demo Article',
        summary: 'Demo educational summary: Rejected article.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Archived Demo Article',
        summary: 'Demo educational summary: Archived article.',
        coverImageAlt: 'Cover alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
    ]

    // 1. Draft without cover
    await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[0].title,
      summary: customArticles[0].summary,
      bodyMarkdown: customArticles[0].bodyMarkdown,
    })

    // 2. Draft with cover
    const { article: d2 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[1].title,
      summary: customArticles[1].summary,
      bodyMarkdown: customArticles[1].bodyMarkdown,
    })
    await service.uploadCover(doctorId, d2.id, {
      file: { buffer: tinyPngBuffer },
      version: d2.version,
      coverImageAlt: 'Cover alt',
    })

    // 3. Pending review
    const { article: d3 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[2].title,
      summary: customArticles[2].summary,
      bodyMarkdown: customArticles[2].bodyMarkdown,
    })
    const { article: s3 } = await service.submit(doctorId, d3.id, { version: d3.version })

    // 4. Modified draft
    await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[3].title,
      summary: 'User edited summary — must not be overwritten',
      bodyMarkdown: customArticles[3].bodyMarkdown,
    })

    // 5. Rejected article
    const { article: d5 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[4].title,
      summary: customArticles[4].summary,
      bodyMarkdown: customArticles[4].bodyMarkdown,
    })
    const { article: s5 } = await service.submit(doctorId, d5.id, { version: d5.version })
    await service.reject(adminId, s5.id, { version: s5.version, reason: 'Keep rejected' })

    // 6. Archived article
    const { article: d6 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: customArticles[5].title,
      summary: customArticles[5].summary,
      bodyMarkdown: customArticles[5].bodyMarkdown,
    })
    const { article: s6 } = await service.submit(doctorId, d6.id, { version: d6.version })
    const { article: p6 } = await service.approve(adminId, s6.id, { version: s6.version })
    await service.archive(adminId, p6.id, { version: p6.version, reason: 'Keep archived' })

    const result = await seedHealthHubDemo({
      pool,
      articleService: service,
      articles: customArticles,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })

    expect(result.createdCount).toBe(0)
    expect(result.recoveredCount).toBe(3)
    expect(result.preservedModifiedCount).toBe(1)
    expect(result.preservedTerminalCount).toBe(2)

    const pendingRevisions = await service.listRevisionsForAdmin(adminId, s3.id)
    expect(pendingRevisions.revisions).toHaveLength(1)
    expect(pendingRevisions.revisions[0].changeType).toBe('submitted')
    const pendingEvents = await service.listModerationEventsForAdmin(adminId, s3.id)
    expect(pendingEvents.events.map(e => e.action)).toEqual(['approved', 'submitted'])
  })

  it('aborts safely if an unexpected account occupies reserved synthetic email without modifying unrelated accounts', async () => {
    await pool.query(
      `UPDATE users SET full_name = 'Tampered Name' WHERE email = $1`,
      [DEMO_ADMIN_EMAIL],
    )

    await expect(ensureSyntheticAccounts(pool)).rejects.toThrow('Unexpected account occupies reserved synthetic admin email')

    const unrelated = await pool.query('SELECT full_name FROM users WHERE id = $1', [unrelatedAdminId])
    expect(unrelated.rows[0].full_name).toBe('Unrelated Admin')
  })

  it('prevents duplicate articles when demo title or language is edited and under concurrent seed execution', async () => {
    // Restore tampered admin name from previous test
    await pool.query(
      `UPDATE users SET full_name = 'MedReach Demo Content Moderator (Synthetic)' WHERE email = $1`,
      [DEMO_ADMIN_EMAIL],
    )
    const { doctorId } = await ensureSyntheticAccounts(pool)

    // Edit title and language on two seeded demo articles and confirm no duplicate is created
    const diabetesRow = await pool.query(
      `SELECT id FROM health_articles WHERE author_doctor_id = $1 AND title = 'Understanding Type 2 Diabetes'`,
      [doctorId],
    )
    await pool.query(
      `UPDATE health_articles SET title = 'Edited Diabetes Guide Title', language = 'hi' WHERE id = $1`,
      [diabetesRow.rows[0].id],
    )

    const beforeCount = await pool.query('SELECT COUNT(*)::int AS count FROM health_articles WHERE author_doctor_id = $1', [doctorId])
    const afterEditRun = await seedHealthHubDemo({
      pool,
      articleService: service,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })
    expect(afterEditRun.createdCount).toBe(0)
    expect(afterEditRun.preservedUnmatchedCount).toBeGreaterThanOrEqual(1)
    expect(afterEditRun.preservedUnmatched.some(item => item.title === 'Edited Diabetes Guide Title')).toBe(true)
    expect(afterEditRun.unexpectedCount).toBe(1)
    expect(afterEditRun.unexpected[0].reason).toBe('unmatched_existing_records_present')

    const afterCount = await pool.query('SELECT COUNT(*)::int AS count FROM health_articles WHERE author_doctor_id = $1', [doctorId])
    expect(afterCount.rows[0].count).toBe(beforeCount.rows[0].count)

    // Clear test-only articles in the ephemeral medreach_test schema before concurrent seed check
    await pool.query('TRUNCATE TABLE article_moderation_events, article_revisions, health_articles')

    // Concurrent seed execution on a fresh set of custom articles creates each article exactly once
    const concurrentArticles = [
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Concurrent Demo Article One',
        summary: 'Demo educational summary: Concurrent test one.',
        coverImageAlt: 'Alt one',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        sourceUrl: 'https://www.who.int/news-room/fact-sheets/detail/concurrent-one',
        bodyMarkdown: 'Concurrent educational body text over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'diabetes',
        language: 'en',
        title: 'Concurrent Demo Article Two',
        summary: 'Demo educational summary: Concurrent test two.',
        coverImageAlt: 'Alt two',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'diabetes' },
        sourceUrl: 'https://www.who.int/news-room/fact-sheets/detail/concurrent-two',
        bodyMarkdown: 'Concurrent educational body text over fifty non-whitespace characters.',
      },
    ]

    const [runA, runB] = await Promise.all([
      seedHealthHubDemo({
        pool,
        articleService: service,
        articles: concurrentArticles,
        coverGenerator: async () => tinyPngBuffer,
        assertTargetDatabase: async () => {},
      }),
      seedHealthHubDemo({
        pool,
        articleService: service,
        articles: concurrentArticles,
        coverGenerator: async () => tinyPngBuffer,
        assertTargetDatabase: async () => {},
      }),
    ])

    expect(runA.createdCount + runB.createdCount).toBe(2)
    expect(runA.skippedCount + runB.skippedCount).toBe(2)
    const concurrentRows = await pool.query(
      `SELECT COUNT(*)::int AS count FROM health_articles WHERE author_doctor_id = $1 AND title LIKE 'Concurrent Demo Article%'`,
      [doctorId],
    )
    expect(concurrentRows.rows[0].count).toBe(2)
  })

  it('does not auto-publish previously withdrawn or user-modified drafts even if text matches seed content', async () => {
    const { doctorId } = await ensureSyntheticAccounts(pool)

    const withdrawalArticles = [
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'Withdrawn Demo Draft',
        summary: 'Demo educational summary: Withdrawn draft test.',
        coverImageAlt: 'Withdrawn alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
      {
        categorySlug: 'general-health',
        language: 'en',
        title: 'User Edited And Reverted Draft',
        summary: 'Demo educational summary: Reverted draft test.',
        coverImageAlt: 'Reverted alt',
        coverPalette: { bgStart: '#000', bgEnd: '#111', accent: '#fff', motif: 'water' },
        bodyMarkdown: 'Educational body text that is comfortably over fifty non-whitespace characters.',
      },
    ]

    // 1. Submitted then withdrawn back to draft (text still matches original seed content)
    const { article: w1 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: withdrawalArticles[0].title,
      summary: withdrawalArticles[0].summary,
      bodyMarkdown: withdrawalArticles[0].bodyMarkdown,
    })
    const { article: s1 } = await service.submit(doctorId, w1.id, { version: w1.version })
    await service.withdraw(doctorId, s1.id, { version: s1.version })

    // 2. Draft modified via update() then reverted back to exact original text (version > 1)
    const { article: m1 } = await service.createDraft(doctorId, {
      categoryId: 1,
      language: 'en',
      title: withdrawalArticles[1].title,
      summary: withdrawalArticles[1].summary,
      bodyMarkdown: withdrawalArticles[1].bodyMarkdown,
    })
    const { article: m2 } = await service.update(doctorId, m1.id, {
      version: m1.version,
      summary: 'Temporary user edit',
    })
    await service.update(doctorId, m2.id, {
      version: m2.version,
      summary: withdrawalArticles[1].summary,
    })

    const result = await seedHealthHubDemo({
      pool,
      articleService: service,
      articles: withdrawalArticles,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })

    expect(result.createdCount).toBe(0)
    expect(result.recoveredCount).toBe(0)
    expect(result.preservedWithdrawnCount).toBe(1)
    expect(result.preservedModifiedCount).toBe(1)

    const statuses = await pool.query(
      `SELECT title, status FROM health_articles WHERE author_doctor_id = $1 AND title = ANY($2::text[]) ORDER BY title`,
      [doctorId, [withdrawalArticles[0].title, withdrawalArticles[1].title]],
    )
    expect(statuses.rows).toEqual([
      { title: withdrawalArticles[1].title, status: 'draft' },
      { title: withdrawalArticles[0].title, status: 'draft' },
    ])
  })

  it('refreshes published demo covers idempotently while preserving revision history and untouched genuine/modified/rejected/archived articles', async () => {
    await pool.query('TRUNCATE TABLE article_moderation_events, article_revisions, health_articles')
    const { doctorId, adminId } = await ensureSyntheticAccounts(pool)

    // Seed 10 demo articles initially using tinyPngBuffer (PNG)
    const seeded = await seedHealthHubDemo({
      pool,
      articleService: service,
      coverGenerator: async () => tinyPngBuffer,
      assertTargetDatabase: async () => {},
    })
    expect(seeded.createdCount).toBe(10)

    // Genuine doctor published article must never be touched
    const { article: genDraft } = await service.createDraft(genuineDoctorId, {
      categoryId: 1,
      language: 'en',
      title: 'Genuine Doctor Guide',
      summary: 'Genuine clinical summary.',
      bodyMarkdown: 'Genuine clinical guidance paragraph over fifty non-whitespace characters.',
    })
    const { article: genSub } = await service.submit(genuineDoctorId, genDraft.id, { version: genDraft.version })
    const { article: genPub } = await service.approve(unrelatedAdminId, genSub.id, { version: genSub.version })

    // Modify one demo article summary so refresh preserves it
    const modTarget = await pool.query(
      `SELECT id, version FROM health_articles WHERE author_doctor_id = $1 AND title = 'Understanding Type 2 Diabetes'`,
      [doctorId],
    )
    await service.update(doctorId, Number(modTarget.rows[0].id), {
      version: Number(modTarget.rows[0].version),
      summary: 'User customized diabetes summary',
    })

    // First cover refresh upgrades the 9 unmodified published demo articles to real WebP covers
    const firstRefresh = await refreshHealthHubDemoCovers({
      pool,
      articleService: service,
      coverStorage,
      assertTargetDatabase: async () => {},
    })
    expect(firstRefresh.refreshedCount).toBe(9)
    expect(firstRefresh.skippedCount).toBe(0)
    expect(firstRefresh.preservedCount).toBe(1)

    // Revision history preserved for refreshed article
    const waterRow = await pool.query(
      `SELECT id FROM health_articles WHERE author_doctor_id = $1 AND title = 'Everyday Habits for Safe Drinking Water'`,
      [doctorId],
    )
    const waterRevisions = await service.listRevisionsForAdmin(adminId, Number(waterRow.rows[0].id))
    expect(waterRevisions.revisions.length).toBeGreaterThanOrEqual(2)

    // Genuine article untouched
    const genAfter = await service.getPublicById(genPub.id)
    expect(genAfter.article.hasCoverImage).toBe(false)

    // Second cover refresh is idempotent (skips all 9 already-refreshed articles by byte identity)
    const secondRefresh = await refreshHealthHubDemoCovers({
      pool,
      articleService: service,
      coverStorage,
      assertTargetDatabase: async () => {},
    })
    expect(secondRefresh.refreshedCount).toBe(0)
    expect(secondRefresh.skippedCount).toBe(9)
    expect(secondRefresh.preservedCount).toBe(1)

    // Changing the underlying asset bytes for one item (with same MIME and alt text) triggers refresh
    const thirdRefresh = await refreshHealthHubDemoCovers({
      pool,
      articleService: service,
      coverStorage,
      coverLoader: async item => (
        item.title === 'Everyday Habits for Safe Drinking Water'
          ? tinyPngBuffer
          : loadDemoCoverBuffer(item)
      ),
      assertTargetDatabase: async () => {},
    })
    expect(thirdRefresh.refreshedCount).toBe(1)
    expect(thirdRefresh.refreshed[0].title).toBe('Everyday Habits for Safe Drinking Water')
    expect(thirdRefresh.skippedCount).toBe(8)
    expect(thirdRefresh.preservedCount).toBe(1)
  }, 15_000)
})
