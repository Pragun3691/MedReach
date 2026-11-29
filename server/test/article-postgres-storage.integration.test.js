import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createPostgresArticleCoverStorage, generateArticleCoverKey } from '../src/storage/article-cover.storage.js'
import { up } from '../migrations/1792500000000_create-article-cover-objects.js'

describe.skipIf(!process.env.TEST_DATABASE_URL)('durable PostgreSQL article covers', () => {
  let base, pool, schema
  beforeAll(async () => {
    const { connectionString } = assertSafeTestDatabaseUrl(process.env.TEST_DATABASE_URL)
    base = new pg.Pool({ connectionString })
    await assertConnectedTestDatabase(base)
    schema = `article_storage_${randomUUID().replaceAll('-', '')}`
    await base.query(`CREATE SCHEMA "${schema}"`)
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` })
    const pgm = new MigrationBuilder({}, undefined, false)
    up(pgm)
    await pool.query(pgm.getSql())
  })
  afterAll(async () => {
    await pool?.end()
    if (schema) { await assertConnectedTestDatabase(base); await base.query(`DROP SCHEMA "${schema}" CASCADE`) }
    await base?.end()
  })
  it('persists immutable bytes across adapter instances and deletes only the requested key', async () => {
    const first = createPostgresArticleCoverStorage({ databaseProvider: () => pool })
    const key = generateArticleCoverKey({ articleId: 1, extension: 'webp' })
    const buffer = Buffer.from('Synthetic storage contract bytes')
    await first.putObject({ key, buffer, contentType: 'image/webp' })
    await expect(first.putObject({ key, buffer, contentType: 'image/webp' })).rejects.toMatchObject({ code: 'OBJECT_ALREADY_EXISTS' })
    const restarted = createPostgresArticleCoverStorage({ databaseProvider: () => pool })
    expect((await restarted.getObject({ key })).buffer).toEqual(buffer)
    await expect(restarted.deleteObject({ key })).resolves.toEqual({ deleted: true })
    expect(await restarted.getObject({ key })).toBeNull()
  })
  it('serializes quota checks across concurrent uploads and rejects invalid/oversized objects', async () => {
    const storage = createPostgresArticleCoverStorage({ databaseProvider: () => pool, maxStorageBytes: 2097152 })
    const payload = { buffer: Buffer.alloc(1200000, 1), contentType: 'image/webp' }
    const results = await Promise.allSettled([1,2].map(articleId => storage.putObject({ ...payload, key: generateArticleCoverKey({ articleId, extension: 'webp' }) })))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(r => r.status === 'rejected').reason.code).toBe('STORAGE_QUOTA_EXCEEDED')
    expect(Number((await pool.query('SELECT sum(size_bytes) AS bytes FROM article_cover_objects')).rows[0].bytes)).toBe(1200000)
    await expect(storage.putObject({ ...payload, key: '../escape.webp' })).rejects.toMatchObject({ code: 'INVALID_STORAGE_KEY' })
    await expect(storage.putObject({ ...payload, buffer: Buffer.alloc(2097153), key: generateArticleCoverKey({ articleId: 3, extension: 'webp' }) })).rejects.toMatchObject({ code: 'INVALID_OBJECT_PAYLOAD' })
  })
})
