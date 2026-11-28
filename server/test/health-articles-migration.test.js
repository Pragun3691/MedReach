import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  articleCategoriesSeed,
  down,
  up,
} from '../migrations/1792000000000_create-health-articles-schema.js'

const expectedCategories = [
  { slug: 'general-health', nameEn: 'General Health', nameHi: 'सामान्य स्वास्थ्य', displayOrder: 1 },
  { slug: 'nutrition-fitness', nameEn: 'Nutrition & Fitness', nameHi: 'पोषण और फिटनेस', displayOrder: 2 },
  { slug: 'diabetes', nameEn: 'Diabetes', nameHi: 'मधुमेह', displayOrder: 3 },
  { slug: 'heart-health', nameEn: 'Heart Health', nameHi: 'हृदय स्वास्थ्य', displayOrder: 4 },
  { slug: 'mental-health', nameEn: 'Mental Health', nameHi: 'मानसिक स्वास्थ्य', displayOrder: 5 },
  { slug: 'womens-health', nameEn: "Women's Health", nameHi: 'महिला स्वास्थ्य', displayOrder: 6 },
  { slug: 'child-health', nameEn: 'Child Health', nameHi: 'बाल स्वास्थ्य', displayOrder: 7 },
  { slug: 'skin-hair', nameEn: 'Skin & Hair', nameHi: 'त्वचा और बाल', displayOrder: 8 },
  { slug: 'preventive-care', nameEn: 'Preventive Care', nameHi: 'रोकथाम देखभाल', displayOrder: 9 },
  { slug: 'other', nameEn: 'Other', nameHi: 'अन्य', displayOrder: 10 },
]

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Health articles migration integration tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Health articles migration integration tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

describe('health articles migration SQL', () => {
  it('creates all four health article tables, constraints, composite foreign keys and indexes', () => {
    const sql = migrationSql(up)

    for (const table of [
      'article_categories',
      'health_articles',
      'article_revisions',
      'article_moderation_events',
    ]) {
      expect(sql).toContain(`CREATE TABLE "${table}"`)
    }

    expect(sql).toContain('health_articles_complete_content_for_review_or_publish')
    expect(sql).toContain('health_articles_cover_image_metadata_consistent')
    expect(sql).toContain('health_articles_published_revision_same_article_fk')
    expect(sql).toContain('article_moderation_events_same_article_revision_fk')
    expect(sql).toContain('article_moderation_events_transition_valid')
    expect(sql).toContain('article_moderation_events_rejected_reason_required')
    expect(sql).toContain('article_moderation_events_archived_reason_required')
    expect(sql).toContain('health_articles_public_published_idx')
    expect(sql).toContain('article_revisions_article_revision_desc_idx')
    expect(sql).toContain('article_moderation_events_article_created_idx')
  })

  it('seeds all ten predefined categories with independent English and Hindi expectations and enforces forward-only behavior', () => {
    const sql = migrationSql(up)

    expect(articleCategoriesSeed).toHaveLength(10)
    expect(expectedCategories).toHaveLength(10)

    for (const category of expectedCategories) {
      expect(sql).toContain(category.slug)
      expect(sql).toContain(category.nameEn)
      expect(sql).toContain(category.nameHi)
    }

    expect(() => down()).toThrow('forward-only')
  })

  it('rejects non-local, wrong-port, wrong-database, or query-parameterized test database URLs without leaking credentials', () => {
    expect(() => assertSafeTestDatabaseUrl('postgresql://user:secret@127.0.0.1:5432/medreach_test')).not.toThrow()

    for (const unsafeUrl of [
      'postgresql://user:secret@localhost:5432/medreach_test',
      'postgresql://user:secret@neon.example.com:5432/medreach_test',
      'postgresql://user:secret@127.0.0.1:5433/medreach_test',
      'postgresql://user:secret@127.0.0.1:5432/medreach_dev',
      'postgresql://user:secret@127.0.0.1:5432/medreach_test?sslmode=disable',
      'postgresql://user:secret@127.0.0.1:5432/medreach_test#frag',
      'http://127.0.0.1:5432/medreach_test',
    ]) {
      let thrown
      try {
        assertSafeTestDatabaseUrl(unsafeUrl)
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(Error)
      expect(thrown.message).not.toContain('secret')
    }
  })
})

const databaseUrl = process.env.DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('health articles PostgreSQL schema integration', () => {
  let basePool
  let pool
  let schema
  let doctorId
  let adminId
  let generalCategoryId
  const validBody = 'A'.repeat(60)

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `health_articles_${randomUUID().replaceAll('-', '')}`
    await basePool.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: false,
      options: `-c search_path=${schema}`,
      max: 5,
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

    const doctorResult = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Dr. Health Author', 'author@example.test', 'test-only', 'doctor')
       RETURNING id`,
    )
    doctorId = doctorResult.rows[0].id
    await pool.query(
      `INSERT INTO doctor_profiles (user_id, qualification) VALUES ($1, 'MBBS, MD')`,
      [doctorId],
    )

    const adminResult = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('MedReach Moderator', 'moderator@example.test', 'test-only', 'admin')
       RETURNING id`,
    )
    adminId = adminResult.rows[0].id

    const categoryResult = await pool.query(
      `SELECT id FROM article_categories WHERE slug = 'general-health'`,
    )
    generalCategoryId = categoryResult.rows[0].id
  }, 30000)

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('creates all four tables and stores all 10 expected categories with exact English and Hindi names', async () => {
    const tables = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
      [schema],
    )
    const tableNames = tables.rows.map(row => row.tablename)
    expect(tableNames).toEqual(expect.arrayContaining([
      'article_categories',
      'article_moderation_events',
      'article_revisions',
      'health_articles',
    ]))

    const categories = await pool.query(
      `SELECT slug, name_en AS "nameEn", name_hi AS "nameHi", display_order AS "displayOrder"
       FROM article_categories
       ORDER BY display_order ASC`,
    )
    expect(categories.rows).toEqual(expectedCategories)

    await expect(pool.query(
      `INSERT INTO article_categories (slug, name_en, name_hi, display_order)
       VALUES ('general-health', 'Duplicate', 'डुप्लिकेट', 99)`,
    )).rejects.toMatchObject({ code: '23505' })
  })

  it('allows incomplete drafts and rejects invalid statuses, languages, and whitespace-bypassed submissions', async () => {
    const draft = await pool.query(
      `INSERT INTO health_articles (author_doctor_id) VALUES ($1) RETURNING id, status, version, title, category_id`,
      [doctorId],
    )
    expect(draft.rows[0]).toMatchObject({ status: 'draft', version: 1, title: '', category_id: null })

    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, status) VALUES ($1, 'invalid_status')`,
      [doctorId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, language) VALUES ($1, 'fr')`,
      [doctorId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, status, category_id, title, body_markdown)
       VALUES ($1, 'pending_review', NULL, 'Short', 'Too short')`,
      [doctorId],
    )).rejects.toMatchObject({ code: '23514' })

    // Tabs/newlines/spaces must not bypass title or body length checks.
    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, status, category_id, title, body_markdown)
       VALUES ($1, 'pending_review', $2, E'\t\n  Hi \r\n', $3)`,
      [doctorId, generalCategoryId, validBody],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, status, category_id, title, body_markdown)
       VALUES ($1, 'pending_review', $2, 'Valid Article Title', E'\n\t   Short body   \r\n' || repeat(' ', 60))`,
      [doctorId, generalCategoryId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, status, category_id, title, body_markdown)
       VALUES ($1, 'pending_review', $2, 'Valid Article Title', $3)`,
      [doctorId, generalCategoryId, validBody],
    )).resolves.toMatchObject({ rowCount: 1 })
  })

  it('enforces foreign keys, duplicate revision numbers, and cross-article revision integrity', async () => {
    await expect(pool.query(
      `INSERT INTO health_articles (author_doctor_id, category_id) VALUES (999999, $1)`,
      [generalCategoryId],
    )).rejects.toMatchObject({ code: '23503' })

    const firstArticle = (await pool.query(
      `INSERT INTO health_articles (author_doctor_id, category_id, title, body_markdown)
       VALUES ($1, $2, 'First Article Title', $3) RETURNING id`,
      [doctorId, generalCategoryId, validBody],
    )).rows[0].id

    const secondArticle = (await pool.query(
      `INSERT INTO health_articles (author_doctor_id, category_id, title, body_markdown)
       VALUES ($1, $2, 'Second Article Title', $3) RETURNING id`,
      [doctorId, generalCategoryId, validBody],
    )).rows[0].id

    const rev1 = (await pool.query(
      `INSERT INTO article_revisions (
         article_id, revision_number, article_version, category_id, language,
         title, summary, body_markdown, cover_image_key, cover_image_mime,
         cover_image_size_bytes, cover_image_alt, change_type, created_by_user_id
       ) VALUES (
         $1, 1, 2, $2, 'en', 'First Article Title', 'Summary', $3,
         'articles/first/cover.webp', 'image/webp', 2048, 'Cover alt', 'submitted', $4
       ) RETURNING id`,
      [firstArticle, generalCategoryId, validBody, doctorId],
    )).rows[0].id

    await expect(pool.query(
      `INSERT INTO article_revisions (
         article_id, revision_number, article_version, category_id, language,
         title, summary, body_markdown, change_type, created_by_user_id
       ) VALUES ($1, 1, 3, $2, 'en', 'Duplicate Rev', '', $3, 'published_edit', $4)`,
      [firstArticle, generalCategoryId, validBody, doctorId],
    )).rejects.toMatchObject({ code: '23505' })

    // Cross-article revision reference in moderation events must fail.
    await expect(pool.query(
      `INSERT INTO article_moderation_events (
         article_id, revision_id, article_version, action, from_status, to_status, actor_user_id
       ) VALUES ($1, $2, 2, 'approved', 'pending_review', 'published', $3)`,
      [secondArticle, rev1, adminId],
    )).rejects.toMatchObject({ code: '23503' })

    // Cross-article published_revision_number must fail.
    await pool.query(
      `INSERT INTO article_revisions (
         article_id, revision_number, article_version, category_id, language,
         title, summary, body_markdown, change_type, created_by_user_id
       ) VALUES ($1, 99, 4, $2, 'en', 'First Rev 99', '', $3, 'published_initial', $4)`,
      [firstArticle, generalCategoryId, validBody, doctorId],
    )

    await expect(pool.query(
      `UPDATE health_articles
       SET status = 'published', published_at = current_timestamp, published_revision_number = 99
       WHERE id = $1`,
      [secondArticle],
    )).rejects.toMatchObject({ code: '23503' })

    await expect(pool.query(
      `UPDATE health_articles
       SET status = 'published', published_at = current_timestamp, published_revision_number = 1
       WHERE id = $1`,
      [firstArticle],
    )).resolves.toMatchObject({ rowCount: 1 })
  })

  it('enforces moderation event transition consistency, revision references, whitespace-safe reasons, and cover metadata', async () => {
    const articleId = (await pool.query(
      `INSERT INTO health_articles (author_doctor_id, category_id, title, body_markdown)
       VALUES ($1, $2, 'Moderation Check Title', $3) RETURNING id`,
      [doctorId, generalCategoryId, validBody],
    )).rows[0].id

    const revisionId = (await pool.query(
      `INSERT INTO article_revisions (
         article_id, revision_number, article_version, category_id, language,
         title, summary, body_markdown, change_type, created_by_user_id
       ) VALUES ($1, 1, 2, $2, 'en', 'Moderation Check Title', '', $3, 'submitted', $4)
       RETURNING id`,
      [articleId, generalCategoryId, validBody, doctorId],
    )).rows[0].id

    // Valid moderation event transitions succeed.
    for (const [action, fromStatus, toStatus, reason] of [
      ['submitted', 'draft', 'pending_review', null],
      ['withdrawn', 'pending_review', 'draft', null],
      ['approved', 'pending_review', 'published', null],
      ['published_edit', 'published', 'published', null],
      ['withdrawn', 'published', 'archived', null],
      ['rejected', 'pending_review', 'rejected', 'Missing clinical references'],
      ['archived', 'published', 'archived', 'Outdated medical guidance'],
    ]) {
      await expect(pool.query(
        `INSERT INTO article_moderation_events (
           article_id, revision_id, article_version, action, from_status, to_status, reason, actor_user_id
         ) VALUES ($1, $2, 2, $3, $4, $5, $6, $7)`,
        [articleId, revisionId, action, fromStatus, toStatus, reason, adminId],
      )).resolves.toMatchObject({ rowCount: 1 })
    }

    // Invalid (action, from_status, to_status) combinations fail.
    for (const [action, fromStatus, toStatus, reason] of [
      ['approved', 'draft', 'published', null],
      ['withdrawn', 'rejected', 'draft', null],
      ['archived', 'pending_review', 'archived', 'Invalid state'],
      ['published_edit', 'draft', 'published', null],
    ]) {
      await expect(pool.query(
        `INSERT INTO article_moderation_events (
           article_id, revision_id, article_version, action, from_status, to_status, reason, actor_user_id
         ) VALUES ($1, $2, 2, $3, $4, $5, $6, $7)`,
        [articleId, revisionId, action, fromStatus, toStatus, reason, adminId],
      )).rejects.toMatchObject({ code: '23514' })
    }

    // NULL revision_id is rejected for all moderation events (including withdrawn & archived).
    await expect(pool.query(
      `INSERT INTO article_moderation_events (
         article_id, revision_id, article_version, action, from_status, to_status, actor_user_id
       ) VALUES ($1, NULL, 2, 'withdrawn', 'pending_review', 'draft', $2)`,
      [articleId, doctorId],
    )).rejects.toMatchObject({ code: '23502' })

    // Whitespace-only (tabs/newlines/spaces) rejection/archive reasons and cover alt fail.
    await expect(pool.query(
      `UPDATE health_articles SET status = 'rejected', rejection_reason = E'\t\n  ' WHERE id = $1`,
      [articleId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO article_moderation_events (
         article_id, revision_id, article_version, action, from_status, to_status, reason, actor_user_id
       ) VALUES ($1, $2, 2, 'rejected', 'pending_review', 'rejected', E'\r\n\t ', $3)`,
      [articleId, revisionId, adminId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO article_moderation_events (
         article_id, revision_id, article_version, action, from_status, to_status, reason, actor_user_id
       ) VALUES ($1, $2, 3, 'archived', 'published', 'archived', E'\t\n ', $3)`,
      [articleId, revisionId, adminId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `UPDATE health_articles
       SET status = 'archived', archived_at = current_timestamp, archived_by_user_id = $2, archive_reason = E'\t\n '
       WHERE id = $1`,
      [articleId, adminId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (
         author_doctor_id, cover_image_key, cover_image_mime, cover_image_size_bytes, cover_image_alt
       ) VALUES ($1, 'articles/1/cover.webp', 'image/webp', 4096, E'\n\t ')`,
      [doctorId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (
         author_doctor_id, cover_image_key, cover_image_mime, cover_image_size_bytes, cover_image_alt
       ) VALUES ($1, 'https://example.com/public.png', 'image/png', 1024, 'Alt')`,
      [doctorId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(pool.query(
      `INSERT INTO health_articles (
         author_doctor_id, cover_image_key, cover_image_mime, cover_image_size_bytes, cover_image_alt
       ) VALUES ($1, 'articles/1/cover.webp', 'image/webp', 4096, 'Healthy meal plate')`,
      [doctorId],
    )).resolves.toMatchObject({ rowCount: 1 })
  })
})
