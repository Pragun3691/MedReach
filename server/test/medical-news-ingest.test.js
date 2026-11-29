import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createMedicalNewsRepository } from '../src/data-access/medical-news.repository.js'
import { createMedicalNewsIngestService } from '../src/services/medical-news-ingest.service.js'

function assertSafeTestDatabaseUrl(connectionString) {
  let url
  try {
    url = new URL(connectionString)
  } catch {
    throw new Error('Medical news ingestion integration tests require a valid local PostgreSQL URL')
  }

  if (
    !['postgres:', 'postgresql:'].includes(url.protocol)
    || url.hostname !== '127.0.0.1'
    || url.port !== '5432'
    || url.pathname !== '/medreach_test'
    || url.search !== ''
    || url.hash !== ''
  ) {
    throw new Error('Medical news ingestion integration tests require postgresql://127.0.0.1:5432/medreach_test with no query parameters or fragment')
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

function makeRssResponse(itemsXml, { status = 200, etag = '"v1"', lastModified = 'Tue, 17 Nov 2026 16:20:00 GMT' } = {}) {
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>CDC Feed</title>${itemsXml}</channel></rss>`
  const encoder = new TextEncoder()
  const bytes = encoder.encode(body)

  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    }),
    {
      status,
      headers: {
        'content-type': 'text/xml; charset=UTF-8',
        etag,
        'last-modified': lastModified,
      },
    },
  )
}

const databaseUrl = process.env.DATABASE_URL
const withDatabase = databaseUrl ? describe : describe.skip

withDatabase('medical news ingestion PostgreSQL integration', () => {
  let basePool
  let pool
  let schema
  let repository

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    basePool = new pg.Pool({ connectionString: databaseUrl, ssl: false })
    schema = `medical_news_ingest_${randomUUID().replaceAll('-', '')}`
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
  })

  afterAll(async () => {
    if (pool) await pool.end()
    if (basePool && schema) {
      await basePool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      await basePool.end()
    }
  })

  it('ingests feeds, handles HTTP 304, isolates upstream failures, and preserves cached items & conditional headers', async () => {
    const seenRequestHeaders = new Map()

    const fetchInitial = async (url, options) => {
      expect(options.redirect).toBe('error')
      seenRequestHeaders.set(url, options.headers)

      if (url.includes('132608.rss')) {
        return makeRssResponse(`
          <item>
            <title>Measles Update</title>
            <link>https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&amp;c=1</link>
            <guid>cdc-1</guid>
            <pubDate>Tue, 17 Nov 2026 16:10:00 GMT</pubDate>
          </item>
        `, { etag: '"etag-newsroom-1"', lastModified: 'Tue, 17 Nov 2026 16:15:00 GMT' })
      }
      return makeRssResponse(`
        <item>
          <title>Food Recall Update</title>
          <link>https://tools.cdc.gov/api/embed/downloader/download.asp?m=379374&amp;c=2</link>
          <guid>cdc-2</guid>
          <pubDate>Fri, 27 Nov 2026 17:45:00 GMT</pubDate>
        </item>
      `, { etag: '"etag-food-1"', lastModified: 'Fri, 27 Nov 2026 17:50:00 GMT' })
    }

    const ingest1 = createMedicalNewsIngestService({ repository, fetchFn: fetchInitial, logger: { warn: () => {} } })
    const res1 = await ingest1.refreshAllActiveSources()
    expect(res1.results).toEqual([
      expect.objectContaining({ sourceKey: 'cdc-online-newsroom', status: 'refreshed', upsertedCount: 1 }),
      expect.objectContaining({ sourceKey: 'cdc-food-safety-outbreaks', status: 'refreshed', upsertedCount: 1 }),
    ])

    // Second run: source 1 returns 304 Not Modified, source 2 fails with HTTP 503
    const fetchSecond = async (url, options) => {
      seenRequestHeaders.set(url, options.headers)
      if (url.includes('132608.rss')) {
        return new Response(null, { status: 304, headers: { etag: '"etag-newsroom-1"' } })
      }
      return new Response('Service Unavailable', { status: 503 })
    }

    const ingest2 = createMedicalNewsIngestService({ repository, fetchFn: fetchSecond, logger: { warn: () => {} } })
    const res2 = await ingest2.refreshAllActiveSources()

    expect(seenRequestHeaders.get('https://tools.cdc.gov/api/v2/resources/media/132608.rss')['If-None-Match']).toBe('"etag-newsroom-1"')
    expect(seenRequestHeaders.get('https://tools.cdc.gov/api/v2/resources/media/379374.rss')['If-Modified-Since']).toBe('Fri, 27 Nov 2026 17:50:00 GMT')

    expect(res2.results).toEqual([
      expect.objectContaining({ sourceKey: 'cdc-online-newsroom', status: 'not_modified' }),
      expect.objectContaining({ sourceKey: 'cdc-food-safety-outbreaks', status: 'failed', errorCode: 'HTTP_503' }),
    ])

    // Cached items and source conditional headers are preserved on failure
    const items = await pool.query('SELECT title FROM medical_news_items ORDER BY id ASC')
    expect(items.rows.map(r => r.title)).toEqual(['Measles Update', 'Food Recall Update'])

    const foodSource = await pool.query(
      "SELECT etag, consecutive_failures, last_error_code FROM medical_news_sources WHERE source_key = 'cdc-food-safety-outbreaks'",
    )
    expect(foodSource.rows[0]).toEqual({
      etag: '"etag-food-1"',
      consecutive_failures: 1,
      last_error_code: 'HTTP_503',
    })
  })

  it('handles cross-source canonical URL collisions deterministically without overwriting attribution', async () => {
    const sharedUrl = 'https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&c=1'
    const sharedUrlXml = 'https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&amp;c=1'
    const fetchCollision = async url => {
      if (url.includes('132608.rss')) {
        return new Response(null, { status: 304 })
      }
      return makeRssResponse(`
        <item>
          <title>Hijacked Headline Attempt</title>
          <link>${sharedUrlXml}</link>
          <guid>food-collision-guid</guid>
          <pubDate>Sat, 28 Nov 2026 10:00:00 GMT</pubDate>
        </item>
      `, { etag: '"etag-food-2"' })
    }

    const ingest = createMedicalNewsIngestService({ repository, fetchFn: fetchCollision, logger: { warn: () => {} } })
    const res = await ingest.refreshAllActiveSources()

    expect(res.results[1]).toMatchObject({
      sourceKey: 'cdc-food-safety-outbreaks',
      status: 'refreshed',
      upsertedCount: 0,
      crossSourceSkippedCount: 1,
    })

    const ownerRow = await pool.query(
      `SELECT s.source_key, i.title
       FROM medical_news_items i
       JOIN medical_news_sources s ON s.id = i.source_id
       WHERE i.canonical_url = $1`,
      [sharedUrl],
    )
    expect(ownerRow.rows[0]).toEqual({
      source_key: 'cdc-online-newsroom',
      title: 'Measles Update',
    })
  })

  it('enforces redirect errors, timeouts, streamed payload size limits, and rolls back etag on persistence failure', async () => {
    const sources = await repository.listActiveSources()
    const newsroom = sources[0]

    // 1. Redirect rejected
    const redirectIngest = createMedicalNewsIngestService({
      repository,
      fetchFn: async () => {
        const err = new TypeError('Failed to fetch: redirect')
        err.type = 'opaqueredirect'
        throw err
      },
      logger: { warn: () => {} },
    })
    expect(await redirectIngest.refreshSource(newsroom)).toMatchObject({
      status: 'failed',
      errorCode: 'REDIRECT_NOT_ALLOWED',
    })

    // 2. Timeout enforced
    const timeoutIngest = createMedicalNewsIngestService({
      repository,
      timeoutMs: 15,
      fetchFn: async (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('Aborted')
          err.name = 'AbortError'
          reject(err)
        })
      }),
      logger: { warn: () => {} },
    })
    expect(await timeoutIngest.refreshSource(newsroom)).toMatchObject({
      status: 'failed',
      errorCode: 'FETCH_TIMEOUT',
    })

    // 3. Streamed > maxBytes rejected
    const oversizedIngest = createMedicalNewsIngestService({
      repository,
      maxBytes: 128,
      fetchFn: async () => makeRssResponse('<item><title>Large</title></item>'.repeat(20)),
      logger: { warn: () => {} },
    })
    expect(await oversizedIngest.refreshSource(newsroom)).toMatchObject({
      status: 'failed',
      errorCode: 'PAYLOAD_TOO_LARGE',
    })

    // 4. Transaction rollback never advances conditional-fetch metadata
    const beforeEtag = (await pool.query('SELECT etag FROM medical_news_sources WHERE id = $1', [newsroom.id])).rows[0].etag
    await expect(repository.persistSourceRefreshSuccess({
      sourceId: newsroom.id,
      etag: '"should-rollback"',
      items: [{
        externalGuid: 'bad-guid',
        canonicalUrl: 'https://tools.cdc.gov/bad',
        title: '   ', // violates nonblank check constraint
        category: 'public-health',
        language: 'en',
        publishedAt: new Date('2026-11-28T10:00:00Z'),
      }],
    })).rejects.toThrow()

    const afterEtag = (await pool.query('SELECT etag FROM medical_news_sources WHERE id = $1', [newsroom.id])).rows[0].etag
    expect(afterEtag).toBe(beforeEtag)
  })

  it('prunes items older than 180 days and caps retained items per source', async () => {
    const sources = await repository.listActiveSources()
    const newsroomId = Number(sources[0].id)

    const now = Date.now()
    const recentItems = [1, 2, 3].map(n => ({
      externalGuid: `retain-${n}`,
      canonicalUrl: `https://tools.cdc.gov/retain-${n}`,
      title: `Retained ${n}`,
      category: 'public-health',
      language: 'en',
      publishedAt: new Date(now - n * 60_000),
    }))
    const staleItem = {
      externalGuid: 'stale-200d',
      canonicalUrl: 'https://tools.cdc.gov/stale-200d',
      title: 'Stale 200 Days',
      category: 'public-health',
      language: 'en',
      publishedAt: new Date(now - 200 * 24 * 60 * 60 * 1000),
    }

    const result = await repository.persistSourceRefreshSuccess({
      sourceId: newsroomId,
      items: [...recentItems, staleItem],
      maxItemsPerSource: 2,
      maxAgeDays: 180,
    })

    expect(result.prunedCount).toBeGreaterThanOrEqual(2)
    const remaining = await pool.query(
      'SELECT external_guid FROM medical_news_items WHERE source_id = $1 ORDER BY published_at DESC',
      [newsroomId],
    )
    expect(remaining.rows).toHaveLength(2)
    expect(remaining.rows.map(r => r.external_guid)).toEqual(['retain-1', 'retain-2'])
  })

  it('cancels stalled response streams on timeout and preserves cached items on empty/invalid feeds', async () => {
    const sources = await repository.listActiveSources()
    const newsroom = sources[0]
    let cancelled = false

    const stalledIngest = createMedicalNewsIngestService({
      repository,
      timeoutMs: 20,
      fetchFn: async () => new Response(
        new ReadableStream({
          pull() {
            return new Promise(() => {})
          },
          cancel() {
            cancelled = true
          },
        }),
        { status: 200 },
      ),
      logger: { warn: () => {} },
    })

    const stalledRes = await stalledIngest.refreshSource(newsroom)
    expect(stalledRes).toMatchObject({ status: 'failed', errorCode: 'FETCH_TIMEOUT' })
    expect(cancelled).toBe(true)

    const emptyIngest = createMedicalNewsIngestService({
      repository,
      fetchFn: async () => new Response('   ', { status: 200 }),
      logger: { warn: () => {} },
    })
    expect(await emptyIngest.refreshSource(newsroom)).toMatchObject({
      status: 'failed',
      errorCode: 'EMPTY_FEED',
    })

    const countAfter = await pool.query(
      'SELECT COUNT(*)::int AS count FROM medical_news_items WHERE source_id = $1',
      [newsroom.id],
    )
    expect(countAfter.rows[0].count).toBe(2)
  })
})
