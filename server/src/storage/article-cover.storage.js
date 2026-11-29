import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPool } from '../db/pool.js'
import { env } from '../config/env.js'

export const MAX_COVER_OBJECT_BYTES = 2 * 1024 * 1024
export const COVER_STORAGE_KEY_PATTERN =
  /^articles\/[1-9]\d*\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/

const EXTENSION_MIME = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

export class ArticleCoverStorageError extends Error {
  constructor(code, message, cause) {
    super(message, cause ? { cause } : undefined)
    this.name = 'ArticleCoverStorageError'
    this.code = code
  }
}

export function assertValidCoverStorageKey(key) {
  if (
    typeof key !== 'string'
    || !COVER_STORAGE_KEY_PATTERN.test(key)
    || key.includes('..')
    || key.includes('\\')
  ) {
    throw new ArticleCoverStorageError('INVALID_STORAGE_KEY', 'Invalid article cover storage key.')
  }
  return key
}

export function generateArticleCoverKey({ articleId, extension }) {
  if (!Number.isSafeInteger(articleId) || articleId <= 0) {
    throw new ArticleCoverStorageError('INVALID_ARTICLE_ID', 'Article ID must be a positive integer.')
  }
  if (!Object.hasOwn(EXTENSION_MIME, extension)) {
    throw new ArticleCoverStorageError('INVALID_COVER_EXTENSION', 'Unsupported cover image extension.')
  }
  return `articles/${articleId}/${randomUUID()}.${extension}`
}

function mimeFromKey(key) {
  const ext = key.slice(key.lastIndexOf('.') + 1)
  return EXTENSION_MIME[ext] ?? null
}

function assertPayloadAndContentType(key, buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > MAX_COVER_OBJECT_BYTES) {
    throw new ArticleCoverStorageError('INVALID_OBJECT_PAYLOAD', 'Cover object buffer is invalid or exceeds size limit.')
  }
  const expectedMime = mimeFromKey(key)
  if (!expectedMime || contentType !== expectedMime) {
    throw new ArticleCoverStorageError(
      'INVALID_CONTENT_TYPE',
      'Cover object content type must match the storage key extension.',
    )
  }
}

export function createMemoryArticleCoverStorage() {
  const objects = new Map()

  return {
    isConfigured: true,

    async putObject({ key, buffer, contentType }) {
      assertValidCoverStorageKey(key)
      assertPayloadAndContentType(key, buffer, contentType)
      if (objects.has(key)) {
        throw new ArticleCoverStorageError('OBJECT_ALREADY_EXISTS', 'Article cover object key already exists.')
      }

      const copy = Buffer.from(buffer)
      objects.set(key, { buffer: copy, contentType, sizeBytes: copy.length })
      return { key, sizeBytes: copy.length, cleanupWarning: false }
    },

    async getObject({ key }) {
      assertValidCoverStorageKey(key)
      const entry = objects.get(key)
      if (!entry) return null
      return {
        buffer: Buffer.from(entry.buffer),
        contentType: entry.contentType,
        sizeBytes: entry.sizeBytes,
      }
    },

    async deleteObject({ key }) {
      assertValidCoverStorageKey(key)
      const deleted = objects.delete(key)
      return { deleted }
    },
  }
}

/**
 * Local filesystem adapter for development and isolated testing.
 * Security boundary: the local storage root must be controlled exclusively by the application
 * and trusted OS administrators; this adapter does not protect against a malicious local
 * administrator or concurrent out-of-band filesystem manipulation.
 */
export function createLocalArticleCoverStorage({ baseDir, fsPromises = fs }) {
  if (typeof baseDir !== 'string' || baseDir.trim() === '') {
    throw new ArticleCoverStorageError('INVALID_STORAGE_CONFIG', 'Local cover storage directory is required.')
  }
  const rootDir = path.resolve(baseDir)

  function resolveInsideRoot(key) {
    assertValidCoverStorageKey(key)
    const targetPath = path.resolve(rootDir, key)
    if (!targetPath.startsWith(`${rootDir}${path.sep}`)) {
      throw new ArticleCoverStorageError('INVALID_STORAGE_KEY', 'Resolved storage path escapes storage root.')
    }
    return targetPath
  }

  async function assertRealPathInsideRoot(candidatePath, realRoot) {
    const resolved = await fsPromises.realpath(candidatePath)
    if (!resolved.startsWith(`${realRoot}${path.sep}`) && resolved !== realRoot) {
      throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Resolved storage path escapes real storage root.')
    }
    return resolved
  }

  async function ensureSafeRoot() {
    let rootStats = null
    try {
      rootStats = await fsPromises.lstat(rootDir)
    } catch (err) {
      if (err?.code !== 'ENOENT') {
        throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Unable to inspect cover storage root.', err)
      }
    }

    if (rootStats) {
      if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
        throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Cover storage root must be a real directory.')
      }
    } else {
      await fsPromises.mkdir(rootDir, { recursive: true })
    }

    return fsPromises.realpath(rootDir)
  }

  async function ensureSafeDirectoryChain(key, realRoot) {
    const segments = key.split('/').slice(0, -1)
    let current = rootDir
    for (const segment of segments) {
      current = path.join(current, segment)
      let stats = null
      try {
        stats = await fsPromises.lstat(current)
      } catch (err) {
        if (err?.code !== 'ENOENT') {
          throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Unable to inspect intermediate storage directory.', err)
        }
      }

      if (stats) {
        if (stats.isSymbolicLink() || !stats.isDirectory()) {
          throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Intermediate storage path is not a safe directory.')
        }
        await assertRealPathInsideRoot(current, realRoot)
      } else {
        try {
          await fsPromises.mkdir(current)
        } catch (err) {
          if (err?.code !== 'EEXIST') {
            throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Unable to create intermediate storage directory.', err)
          }
        }
        const createdStats = await fsPromises.lstat(current)
        if (createdStats.isSymbolicLink() || !createdStats.isDirectory()) {
          throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Intermediate storage path is not a safe directory.')
        }
        await assertRealPathInsideRoot(current, realRoot)
      }
    }
  }

  async function verifyExistingDirectoryChain(key, realRoot) {
    const segments = key.split('/').slice(0, -1)
    let current = rootDir
    for (const segment of segments) {
      current = path.join(current, segment)
      const stats = await fsPromises.lstat(current)
      if (stats.isSymbolicLink() || !stats.isDirectory()) {
        throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Intermediate storage path is not a safe directory.')
      }
      await assertRealPathInsideRoot(current, realRoot)
    }
  }

  return {
    isConfigured: true,

    async putObject({ key, buffer, contentType }) {
      const targetPath = resolveInsideRoot(key)
      assertPayloadAndContentType(key, buffer, contentType)

      const realRoot = await ensureSafeRoot()
      await ensureSafeDirectoryChain(key, realRoot)

      try {
        await fsPromises.lstat(targetPath)
        throw new ArticleCoverStorageError('OBJECT_ALREADY_EXISTS', 'Article cover object key already exists.')
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code !== 'ENOENT') {
          throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Unable to inspect target cover storage path.', err)
        }
      }

      const tempPath = `${targetPath}.${randomUUID()}.tmp`
      try {
        await fsPromises.writeFile(tempPath, buffer, { flag: 'wx' })
        await fsPromises.link(tempPath, targetPath)
      } catch (err) {
        await fsPromises.unlink(tempPath).catch(() => {})
        if (err?.code === 'EEXIST') {
          throw new ArticleCoverStorageError('OBJECT_ALREADY_EXISTS', 'Article cover object key already exists.', err)
        }
        throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Unable to write article cover object.', err)
      }

      let cleanupWarning = false
      try {
        await fsPromises.unlink(tempPath)
      } catch {
        cleanupWarning = true
      }

      return { key, sizeBytes: buffer.length, cleanupWarning }
    },

    async getObject({ key }) {
      const targetPath = resolveInsideRoot(key)
      let realRoot
      try {
        const rootStats = await fsPromises.lstat(rootDir)
        if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
          throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Cover storage root must be a real directory.')
        }
        realRoot = await fsPromises.realpath(rootDir)
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code === 'ENOENT') return null
        throw new ArticleCoverStorageError('STORAGE_READ_FAILED', 'Unable to access cover storage root.', err)
      }

      let stats
      try {
        await verifyExistingDirectoryChain(key, realRoot)
        stats = await fsPromises.lstat(targetPath)
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code === 'ENOENT') return null
        throw new ArticleCoverStorageError('STORAGE_READ_FAILED', 'Unable to read cover object metadata.', err)
      }

      if (stats.isSymbolicLink() || !stats.isFile()) {
        throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Cover storage target is not a regular file.')
      }
      await assertRealPathInsideRoot(targetPath, realRoot)

      if (stats.size <= 0 || stats.size > MAX_COVER_OBJECT_BYTES) {
        throw new ArticleCoverStorageError('INVALID_OBJECT_PAYLOAD', 'Stored cover object exceeds allowed bounds.')
      }

      try {
        const buffer = await fsPromises.readFile(targetPath)
        if (buffer.length <= 0 || buffer.length > MAX_COVER_OBJECT_BYTES) {
          throw new ArticleCoverStorageError('INVALID_OBJECT_PAYLOAD', 'Stored cover object exceeds allowed bounds.')
        }
        return {
          buffer,
          contentType: mimeFromKey(key),
          sizeBytes: buffer.length,
        }
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code === 'ENOENT') return null
        throw new ArticleCoverStorageError('STORAGE_READ_FAILED', 'Unable to read cover object.', err)
      }
    },

    async deleteObject({ key }) {
      const targetPath = resolveInsideRoot(key)
      let realRoot
      try {
        const rootStats = await fsPromises.lstat(rootDir)
        if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
          throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Cover storage root must be a real directory.')
        }
        realRoot = await fsPromises.realpath(rootDir)
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code === 'ENOENT') return { deleted: false }
        throw new ArticleCoverStorageError('STORAGE_DELETE_FAILED', 'Unable to access cover storage root.', err)
      }

      let stats
      try {
        await verifyExistingDirectoryChain(key, realRoot)
        stats = await fsPromises.lstat(targetPath)
      } catch (err) {
        if (err instanceof ArticleCoverStorageError) throw err
        if (err?.code === 'ENOENT') return { deleted: false }
        throw new ArticleCoverStorageError('STORAGE_DELETE_FAILED', 'Unable to inspect cover object for deletion.', err)
      }

      if (stats.isSymbolicLink() || !stats.isFile()) {
        throw new ArticleCoverStorageError('UNSAFE_STORAGE_PATH', 'Cover storage target is not a regular file.')
      }
      await assertRealPathInsideRoot(targetPath, realRoot)

      try {
        await fsPromises.unlink(targetPath)
        return { deleted: true }
      } catch (err) {
        if (err?.code === 'ENOENT') return { deleted: false }
        throw new ArticleCoverStorageError('STORAGE_DELETE_FAILED', 'Unable to delete cover object.', err)
      }
    },
  }
}

export function createPostgresArticleCoverStorage({ databaseProvider = getPool, maxStorageBytes = 64 * 1024 * 1024 } = {}) {
  if (!Number.isSafeInteger(maxStorageBytes) || maxStorageBytes < MAX_COVER_OBJECT_BYTES) {
    throw new ArticleCoverStorageError('INVALID_STORAGE_QUOTA', 'Cover storage quota must allow at least one maximum-sized cover.')
  }
  return {
    isConfigured: true,
    async putObject({ key, buffer, contentType }) {
      assertValidCoverStorageKey(key)
      assertPayloadAndContentType(key, buffer, contentType)
      const client = await databaseProvider().connect()
      let destroy = false
      try {
        await client.query('BEGIN')
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('medreach:article-cover-quota',0))")
        const used = (await client.query('SELECT COALESCE(sum(size_bytes),0)::text AS used FROM article_cover_objects')).rows[0].used
        if (BigInt(used) + BigInt(buffer.length) > BigInt(maxStorageBytes)) {
          throw new ArticleCoverStorageError('STORAGE_QUOTA_EXCEEDED', 'Article cover storage quota reached.')
        }
        await client.query('INSERT INTO article_cover_objects(key,content_type,size_bytes,data) VALUES($1,$2,$3,$4)', [key,contentType,buffer.length,buffer])
        try { await client.query('COMMIT') } catch (error) { destroy = true; throw error }
        return { key, sizeBytes: buffer.length, cleanupWarning: false }
      } catch (error) {
        if (!destroy) try { await client.query('ROLLBACK') } catch { destroy = true }
        if (error.code === '23505') throw new ArticleCoverStorageError('OBJECT_ALREADY_EXISTS', 'Cover object already exists.')
        throw error
      } finally { client.release(destroy) }
    },
    async getObject({ key }) {
      assertValidCoverStorageKey(key)
      const row = (await databaseProvider().query('SELECT content_type,size_bytes,data FROM article_cover_objects WHERE key=$1', [key])).rows[0]
      if (!row) return null
      assertPayloadAndContentType(key, row.data, row.content_type)
      if (row.data.length !== row.size_bytes) throw new ArticleCoverStorageError('INVALID_OBJECT_PAYLOAD', 'Cover byte size does not match metadata.')
      return { buffer: row.data, contentType: row.content_type, sizeBytes: row.size_bytes }
    },
    async deleteObject({ key }) {
      assertValidCoverStorageKey(key)
      const result = await databaseProvider().query('DELETE FROM article_cover_objects WHERE key=$1', [key])
      return { deleted: result.rowCount > 0 }
    },
  }
}

export function createArticleCoverStorageFromEnv(envConfig = env) {
  const driver = envConfig.ARTICLE_COVER_STORAGE_DRIVER ?? (envConfig.NODE_ENV === 'test' ? 'memory' : 'postgres')
  if (driver === 'postgres') return createPostgresArticleCoverStorage({ maxStorageBytes: envConfig.ARTICLE_COVER_MAX_STORAGE_BYTES })
  if (envConfig.NODE_ENV === 'production') {
    throw new ArticleCoverStorageError(
      'PRODUCTION_STORAGE_UNCONFIGURED',
      'Local filesystem cover storage is disabled in production until a private object storage provider is configured.',
    )
  }

  if (driver === 'memory') {
    return createMemoryArticleCoverStorage()
  }

  const defaultLocalDir = fileURLToPath(new URL('../../storage/article-covers', import.meta.url))
  return createLocalArticleCoverStorage({
    baseDir: envConfig.ARTICLE_COVER_LOCAL_DIR
      ? path.resolve(envConfig.ARTICLE_COVER_LOCAL_DIR)
      : defaultLocalDir,
  })
}

export function createUnconfiguredArticleCoverStorage() {
  const fail = () => Promise.reject(new ArticleCoverStorageError(
    'PRODUCTION_STORAGE_UNCONFIGURED',
    'Local filesystem cover storage is disabled in production until a private object storage provider is configured.',
  ))

  return {
    isConfigured: false,
    putObject: fail,
    getObject: fail,
    deleteObject: fail,
  }
}

export function resolveArticleCoverStorageFromEnv(envConfig = env) {
  try {
    return createArticleCoverStorageFromEnv(envConfig)
  } catch (err) {
    if (err instanceof ArticleCoverStorageError && err.code === 'PRODUCTION_STORAGE_UNCONFIGURED') {
      return createUnconfiguredArticleCoverStorage()
    }
    throw err
  }
}
