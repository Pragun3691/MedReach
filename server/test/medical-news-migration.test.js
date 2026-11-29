import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  down,
  medicalNewsSourcesSeed,
  up,
} from '../migrations/1792010000000_create-medical-news-schema.js'

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Medical news migration integration tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Medical news migration integration tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

describe('medical news migration SQL', () => {
  it('creates medical_news_sources and medical_news_items with constraints, indexes, and rollback', () => {
    const upSql = migrationSql(up)
    const downSql = migrationSql(down)

    expect(upSql).toContain('CREATE TABLE "medical_news_sources"')
    expect(upSql).toContain('CREATE TABLE "medical_news_items"')
    expect(upSql).toContain('medical_news_items_source_guid_unique')
    expect(upSql).toContain('medical_news_sources_consecutive_failures_nonnegative')
    expect(upSql).toContain('medical_news_items_published_idx')
    expect(upSql).toContain('medical_news_items_source_published_idx')
    expect(upSql).toContain('medical_news_items_category_published_idx')

    expect(medicalNewsSourcesSeed).toHaveLength(2)
    expect(upSql).toContain('https://tools.cdc.gov/api/v2/resources/media/132608.rss')
    expect(upSql).toContain('https://tools.cdc.gov/api/v2/resources/media/379374.rss')
    expect(upSql).toContain('Source: CDC')

    expect(downSql).toContain('DROP TABLE "medical_news_items"')
    expect(downSql).toContain('DROP TABLE "medical_news_sources"')
  })
})

const databaseUrl = process.env.DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('medical news migration PostgreSQL integration', () => {
  let basePool
  let pool
  let schema

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `medical_news_mig_${randomUUID().replaceAll('-', '')}`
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
  })

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('seeds both CDC sources with expected columns and defaults', async () => {
    const result = await pool.query(
      `SELECT id, source_key, name, attribution_label, feed_url, homepage_url,
              default_category, language, is_active, consecutive_failures,
              etag, last_modified_header, last_fetched_at, last_success_at,
              last_error_code, created_at, updated_at
       FROM medical_news_sources
       ORDER BY id ASC`,
    )

    expect(result.rows).toHaveLength(2)
    expect(result.rows[0]).toMatchObject({
      source_key: 'cdc-online-newsroom',
      name: 'CDC Online Newsroom',
      attribution_label: 'Source: CDC',
      feed_url: 'https://tools.cdc.gov/api/v2/resources/media/132608.rss',
      homepage_url: 'https://www.cdc.gov/media/',
      default_category: 'public-health',
      language: 'en',
      is_active: true,
      consecutive_failures: 0,
      etag: null,
      last_modified_header: null,
      last_fetched_at: null,
      last_success_at: null,
      last_error_code: null,
    })
    expect(result.rows[1]).toMatchObject({
      source_key: 'cdc-food-safety-outbreaks',
      name: 'CDC Food Safety & Outbreaks',
      attribution_label: 'Source: CDC',
      feed_url: 'https://tools.cdc.gov/api/v2/resources/media/379374.rss',
      homepage_url: 'https://www.cdc.gov/foodsafety/outbreaks/',
      default_category: 'outbreaks-safety',
      language: 'en',
      is_active: true,
      consecutive_failures: 0,
    })
  })

  it('enforces unique source_key, source_id+external_guid, global canonical_url, foreign keys, and field checks', async () => {
    const sources = await pool.query('SELECT id, source_key FROM medical_news_sources ORDER BY id ASC')
    const sourceAId = Number(sources.rows[0].id)
    const sourceBId = Number(sources.rows[1].id)

    // Unique source_key
    await expect(pool.query(
      `INSERT INTO medical_news_sources (source_key, name, attribution_label, feed_url, homepage_url, default_category)
       VALUES ('cdc-online-newsroom', 'Dup', 'Source: CDC', 'https://tools.cdc.gov/a.rss', 'https://www.cdc.gov/', 'public-health')`,
    )).rejects.toThrow()

    // Negative consecutive_failures and non-https URL rejected
    await expect(pool.query(
      `INSERT INTO medical_news_sources (source_key, name, attribution_label, feed_url, homepage_url, default_category, consecutive_failures)
       VALUES ('bad-failures', 'Bad', 'Source: CDC', 'https://tools.cdc.gov/a.rss', 'https://www.cdc.gov/', 'public-health', -1)`,
    )).rejects.toThrow()

    await expect(pool.query(
      `INSERT INTO medical_news_sources (source_key, name, attribution_label, feed_url, homepage_url, default_category)
       VALUES ('bad-url', 'Bad', 'Source: CDC', 'http://tools.cdc.gov/a.rss', 'https://www.cdc.gov/', 'public-health')`,
    )).rejects.toThrow()

    // Insert valid item with default summary/language
    const inserted = await pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, published_at)
       VALUES ($1, 'guid-1', 'https://www.cdc.gov/media/releases/2026/item-1.html', 'Headline 1', 'public-health', '2026-11-28T10:00:00Z')
       RETURNING summary, language, fetched_at`,
      [sourceAId],
    )
    expect(inserted.rows[0].summary).toBe('')
    expect(inserted.rows[0].language).toBe('en')
    expect(inserted.rows[0].fetched_at).toBeInstanceOf(Date)

    // Duplicate external_guid within same source rejected
    await expect(pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, published_at)
       VALUES ($1, 'guid-1', 'https://www.cdc.gov/media/releases/2026/item-1b.html', 'Headline 1b', 'public-health', '2026-11-28T10:00:00Z')`,
      [sourceAId],
    )).rejects.toThrow()

    // Duplicate canonical_url across different sources rejected
    await expect(pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, published_at)
       VALUES ($1, 'guid-2', 'https://www.cdc.gov/media/releases/2026/item-1.html', 'Headline 2', 'outbreaks-safety', '2026-11-28T11:00:00Z')`,
      [sourceBId],
    )).rejects.toThrow()

    // Missing source_id foreign key rejected
    await expect(pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, published_at)
       VALUES (999999, 'guid-missing', 'https://www.cdc.gov/media/releases/2026/missing.html', 'Missing Source', 'public-health', '2026-11-28T12:00:00Z')`,
    )).rejects.toThrow()

    // Blank title or invalid language or non-https canonical_url rejected
    await expect(pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, published_at)
       VALUES ($1, 'guid-blank-title', 'https://www.cdc.gov/media/releases/2026/blank.html', '   ', 'public-health', '2026-11-28T12:00:00Z')`,
      [sourceAId],
    )).rejects.toThrow()

    await expect(pool.query(
      `INSERT INTO medical_news_items (source_id, external_guid, canonical_url, title, category, language, published_at)
       VALUES ($1, 'guid-bad-lang', 'https://www.cdc.gov/media/releases/2026/lang.html', 'Bad Lang', 'public-health', 'fr', '2026-11-28T12:00:00Z')`,
      [sourceAId],
    )).rejects.toThrow()
  })

  it('rolls back cleanly in an isolated disposable test schema', async () => {
    const rollbackSql = migrationSql(down)
    await pool.query(rollbackSql)

    const remainingTables = await pool.query(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = $1
         AND table_name IN ('medical_news_sources', 'medical_news_items')`,
      [schema],
    )
    expect(remainingTables.rows).toHaveLength(0)

    // Re-apply up() so schema remains consistent for any subsequent inspection
    await pool.query(migrationSql(up))
  })
})
