import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import request from 'supertest'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import { createMedicalNewsRepository } from '../src/data-access/medical-news.repository.js'
import { createMedicalNewsService } from '../src/services/medical-news.service.js'

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Medical news API tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Medical news API tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

withDatabase('GET /api/news integration', () => {
  let basePool
  let pool
  let schema
  let repository
  let app

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `medical_news_api_${randomUUID().replaceAll('-', '')}`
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

    repository = createMedicalNewsRepository(() => pool)
    const service = createMedicalNewsService(repository)
    app = createApp({
      medicalNews: service,
      sessionMiddleware: (_req, _res, next) => next(),
      newsRateLimitMax: 50,
    })
  })

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('serves empty state publicly without login and returns safe source metadata', async () => {
    const res = await request(app).get('/api/news')
    expect(res.status).toBe(200)
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toEqual({
      items: [],
      total: 0,
      limit: 12,
      offset: 0,
      sources: [
        expect.objectContaining({
          key: 'cdc-online-newsroom',
          name: 'CDC Online Newsroom',
          attributionLabel: 'Source: CDC',
          homepageUrl: 'https://www.cdc.gov/media/',
          lastSuccessAt: null,
        }),
        expect.objectContaining({
          key: 'cdc-food-safety-outbreaks',
          name: 'CDC Food Safety & Outbreaks',
          attributionLabel: 'Source: CDC',
          homepageUrl: 'https://www.cdc.gov/foodsafety/outbreaks/',
          lastSuccessAt: null,
        }),
      ],
    })
    expect(res.body.sources[0].feedUrl).toBeUndefined()
    expect(res.body.sources[0].etag).toBeUndefined()
  })

  it('supports literal search, source/category filters, pagination, stable ordering, and excludes inactive sources', async () => {
    const sources = await pool.query('SELECT id, source_key FROM medical_news_sources ORDER BY id ASC')
    const newsroomId = Number(sources.rows[0].id)
    const foodId = Number(sources.rows[1].id)

    await repository.persistSourceRefreshSuccess({
      sourceId: newsroomId,
      items: [
        {
          externalGuid: 'g1',
          canonicalUrl: 'https://tools.cdc.gov/1',
          title: '100% Vaccine Coverage Update',
          category: 'public-health',
          language: 'en',
          publishedAt: new Date('2026-11-28T10:00:00Z'),
        },
        {
          externalGuid: 'g2',
          canonicalUrl: 'https://tools.cdc.gov/2',
          title: 'Seasonal Flu Guidance',
          category: 'public-health',
          language: 'en',
          publishedAt: new Date('2026-11-28T10:00:00Z'),
        },
      ],
    })

    await repository.persistSourceRefreshSuccess({
      sourceId: foodId,
      items: [
        {
          externalGuid: 'g3',
          canonicalUrl: 'https://tools.cdc.gov/3',
          title: 'Food Recall Alert',
          category: 'outbreaks-safety',
          language: 'en',
          publishedAt: new Date('2026-11-29T08:00:00Z'),
        },
      ],
    })

    // Stable ordering: published_at DESC, id DESC
    const allRes = await request(app).get('/api/news')
    expect(allRes.status).toBe(200)
    expect(allRes.body.total).toBe(3)
    expect(allRes.body.items.map(i => i.title)).toEqual([
      'Food Recall Alert',
      'Seasonal Flu Guidance',
      '100% Vaccine Coverage Update',
    ])

    // Pagination
    const page2 = await request(app).get('/api/news?limit=2&offset=2')
    expect(page2.status).toBe(200)
    expect(page2.body.total).toBe(3)
    expect(page2.body.items).toHaveLength(1)
    expect(page2.body.items[0].title).toBe('100% Vaccine Coverage Update')

    // Literal % search (must not match wildcard)
    const percentSearch = await request(app).get('/api/news?q=100%25')
    expect(percentSearch.status).toBe(200)
    expect(percentSearch.body.items.map(i => i.title)).toEqual(['100% Vaccine Coverage Update'])

    // Source & category filter
    const filtered = await request(app).get('/api/news?source=cdc-online-newsroom&category=public-health')
    expect(filtered.status).toBe(200)
    expect(filtered.body.total).toBe(2)

    // Inactive source excluded from items and sources
    await pool.query("UPDATE medical_news_sources SET is_active = FALSE WHERE source_key = 'cdc-food-safety-outbreaks'")
    const activeOnly = await request(app).get('/api/news')
    expect(activeOnly.status).toBe(200)
    expect(activeOnly.body.total).toBe(2)
    expect(activeOnly.body.sources.map(s => s.key)).toEqual(['cdc-online-newsroom'])
  })

  it('rejects invalid query parameters with 400 and enforces rate limiting', async () => {
    for (const badQuery of [
      '?limit=0',
      '?limit=51',
      '?offset=-1',
      `?q=${'a'.repeat(121)}`,
      '?unknown=1',
      '?source=INVALID_SOURCE',
    ]) {
      const res = await request(app).get(`/api/news${badQuery}`)
      expect(res.status).toBe(400)
    }

    const limitedApp = createApp({
      medicalNews: createMedicalNewsService(repository),
      sessionMiddleware: (_req, _res, next) => next(),
      newsRateLimitMax: 2,
    })

    expect((await request(limitedApp).get('/api/news')).status).toBe(200)
    expect((await request(limitedApp).get('/api/news')).status).toBe(200)
    expect((await request(limitedApp).get('/api/news')).status).toBe(429)
  })
})
