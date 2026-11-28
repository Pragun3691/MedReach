import { existsSync } from 'node:fs'
import { lstat, link, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ArticleCoverStorageError,
  assertValidCoverStorageKey,
  createArticleCoverStorageFromEnv,
  createLocalArticleCoverStorage,
  createMemoryArticleCoverStorage,
  generateArticleCoverKey,
} from '../src/storage/article-cover.storage.js'

const tempDirs = []

async function createTempStorageDir() {
  const dir = await mkdtemp(join(tmpdir(), 'medreach-cover-storage-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    await rm(dir, { recursive: true, force: true })
  }
})

describe('article cover storage', () => {
  it('generates strict UUID-based keys and rejects traversal or malformed keys', () => {
    const key = generateArticleCoverKey({ articleId: 42, extension: 'webp' })
    expect(key).toMatch(/^articles\/42\/[0-9a-f-]{36}\.webp$/)
    expect(assertValidCoverStorageKey(key)).toBe(key)

    for (const badKey of [
      '../secret.jpg',
      'articles/42/../43/11111111-1111-1111-1111-111111111111.jpg',
      '/articles/42/11111111-1111-1111-1111-111111111111.jpg',
      'articles\\42\\11111111-1111-1111-1111-111111111111.jpg',
      'https://cdn.example.com/cover.jpg',
      'articles/0/11111111-1111-1111-1111-111111111111.jpg',
      'articles/42/not-a-uuid.jpg',
      'articles/42/11111111-1111-1111-1111-111111111111.svg',
    ]) {
      expect(() => assertValidCoverStorageKey(badKey)).toThrow(ArticleCoverStorageError)
    }

    expect(() => generateArticleCoverKey({ articleId: 0, extension: 'jpg' })).toThrow(ArticleCoverStorageError)
    expect(() => generateArticleCoverKey({ articleId: 1, extension: 'gif' })).toThrow(ArticleCoverStorageError)
  })

  it.each(['memory', 'local'])('supports put, get, duplicate rejection, MIME/key mismatch, missing read, and idempotent delete in %s storage', async mode => {
    const storage = mode === 'memory'
      ? createMemoryArticleCoverStorage()
      : createLocalArticleCoverStorage({ baseDir: await createTempStorageDir() })

    const key = generateArticleCoverKey({ articleId: 15, extension: 'png' })
    const payload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])

    // Reject MIME / key extension mismatch.
    await expect(
      storage.putObject({ key, buffer: payload, contentType: 'image/jpeg' }),
    ).rejects.toMatchObject({ code: 'INVALID_CONTENT_TYPE' })

    const putResult = await storage.putObject({ key, buffer: payload, contentType: 'image/png' })
    expect(putResult).toEqual({ key, sizeBytes: payload.length, cleanupWarning: false })

    // Never overwrite an existing object.
    await expect(
      storage.putObject({ key, buffer: payload, contentType: 'image/png' }),
    ).rejects.toMatchObject({ code: 'OBJECT_ALREADY_EXISTS' })

    const fetched = await storage.getObject({ key })
    expect(fetched).toEqual({
      buffer: payload,
      contentType: 'image/png',
      sizeBytes: payload.length,
    })

    // Idempotent deletion.
    expect(await storage.deleteObject({ key })).toEqual({ deleted: true })
    expect(await storage.deleteObject({ key })).toEqual({ deleted: false })
    expect(await storage.getObject({ key })).toBeNull()
  })

  it('prevents concurrent duplicate-key writes from overwriting an existing object', async () => {
    const baseDir = await createTempStorageDir()
    const storage = createLocalArticleCoverStorage({ baseDir })
    const key = generateArticleCoverKey({ articleId: 22, extension: 'jpg' })
    const payloadA = Buffer.from([0xff, 0xd8, 0xff, 0x01])
    const payloadB = Buffer.from([0xff, 0xd8, 0xff, 0x02])

    const results = await Promise.allSettled([
      storage.putObject({ key, buffer: payloadA, contentType: 'image/jpeg' }),
      storage.putObject({ key, buffer: payloadB, contentType: 'image/jpeg' }),
    ])

    const fulfilled = results.filter(item => item.status === 'fulfilled')
    const rejected = results.filter(item => item.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toMatchObject({ code: 'OBJECT_ALREADY_EXISTS' })
  })

  it('reports successful object creation with cleanupWarning when temp unlink fails after link succeeds', async () => {
    const baseDir = await createTempStorageDir()
    const wrappedFs = {
      lstat,
      mkdir,
      realpath,
      writeFile,
      link,
      readFile,
      async unlink(targetPath) {
        if (String(targetPath).endsWith('.tmp')) {
          const err = new Error('Simulated temp cleanup failure')
          err.code = 'EACCES'
          throw err
        }
        return unlink(targetPath)
      },
    }

    const storage = createLocalArticleCoverStorage({ baseDir, fsPromises: wrappedFs })
    const key = generateArticleCoverKey({ articleId: 33, extension: 'webp' })
    const payload = Buffer.from('RIFF\x04\x00\x00\x00WEBP')

    const result = await storage.putObject({ key, buffer: payload, contentType: 'image/webp' })
    expect(result).toEqual({ key, sizeBytes: payload.length, cleanupWarning: true })

    const stored = await storage.getObject({ key })
    expect(stored.buffer).toEqual(payload)
  })

  it('rejects symlink intermediate directories before creating descendants outside root', async () => {
    const baseDir = await createTempStorageDir()
    const outsideDir = await createTempStorageDir()
    const outsideFile = join(outsideDir, 'outside.txt')
    await writeFile(outsideFile, 'secret')

    const storage = createLocalArticleCoverStorage({ baseDir })
    const key = generateArticleCoverKey({ articleId: 9, extension: 'jpg' })
    const articlesDirLink = join(baseDir, 'articles')

    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    await symlink(outsideDir, articlesDirLink, linkType)

    await expect(
      storage.putObject({ key, buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: 'image/jpeg' }),
    ).rejects.toMatchObject({ code: 'UNSAFE_STORAGE_PATH' })
    expect(existsSync(join(outsideDir, '9'))).toBe(false)
    await expect(storage.getObject({ key })).rejects.toMatchObject({ code: 'UNSAFE_STORAGE_PATH' })
    await expect(storage.deleteObject({ key })).rejects.toMatchObject({ code: 'UNSAFE_STORAGE_PATH' })
  })

  it('disables silent local storage in production and supports test/development env selection', () => {
    expect(() => createArticleCoverStorageFromEnv({ NODE_ENV: 'production' })).toThrowError(
      /disabled in production/,
    )
    expect(() => createArticleCoverStorageFromEnv({
      NODE_ENV: 'production',
      ARTICLE_COVER_STORAGE_DRIVER: 'local',
    })).toThrowError(/disabled in production/)

    const testStorage = createArticleCoverStorageFromEnv({ NODE_ENV: 'test' })
    expect(typeof testStorage.putObject).toBe('function')
  })
})
