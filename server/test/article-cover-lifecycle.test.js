import http from 'node:http'
import sharp from 'sharp'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.js'
import {
  ArticleDataError,
  ArticleTransactionOutcomeError,
  createArticleRepository,
} from '../src/data-access/article.repository.js'
import { createInFlightUploadLimiter } from '../src/middleware/article-cover-upload.js'
import { createArticleService } from '../src/services/article.service.js'
import {
  ArticleCoverStorageError,
  createMemoryArticleCoverStorage,
  resolveArticleCoverStorageFromEnv,
} from '../src/storage/article-cover.storage.js'

async function makeSyntheticPng({ width = 32, height = 24 } = {}) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 24, g: 118, b: 102 },
    },
  }).png().toBuffer()
}

function makePrivateArticleRow(overrides = {}) {
  return {
    id: 1,
    author_doctor_id: 10,
    author_full_name: 'Dr. Cover',
    author_qualification: 'MBBS',
    author_is_enabled: true,
    author_verification_status: 'approved',
    category_id: 1,
    category_slug: 'general-health',
    category_name_en: 'General Health',
    category_name_hi: 'सामान्य स्वास्थ्य',
    language: 'en',
    title: 'Cover Test Article',
    summary: 'Summary',
    body_markdown: 'A'.repeat(60),
    cover_image_key: 'articles/1/11111111-1111-1111-1111-111111111111.png',
    cover_image_mime: 'image/png',
    cover_image_size_bytes: 123,
    cover_image_alt: 'Sample alt',
    status: 'draft',
    version: 2,
    published_revision_number: null,
    rejection_reason: null,
    archive_reason: null,
    submitted_at: null,
    reviewed_by_user_id: null,
    reviewed_at: null,
    published_at: null,
    last_edited_after_publish_at: null,
    archived_by_user_id: null,
    archived_at: null,
    created_at: '2026-10-01T00:00:00.000Z',
    updated_at: '2026-10-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('article cover service transaction, cleanup, integrity, and production safety', () => {
  it('cleans up newly uploaded object on definitive database rollback', async () => {
    const storage = createMemoryArticleCoverStorage()
    const putSpy = vi.spyOn(storage, 'putObject')
    const deleteSpy = vi.spyOn(storage, 'deleteObject')
    const png = await makeSyntheticPng()

    const repository = {
      setCoverImage: vi.fn().mockRejectedValue(new ArticleDataError('ARTICLE_CONFLICT')),
    }
    const service = createArticleService(repository, storage)

    await expect(
      service.uploadCover(10, 1, { file: { buffer: png }, version: 1, coverImageAlt: 'Alt' }),
    ).rejects.toMatchObject({ status: 409, code: 'ARTICLE_CONFLICT' })

    expect(putSpy).toHaveBeenCalledOnce()
    const createdKey = putSpy.mock.calls[0][0].key
    expect(deleteSpy).toHaveBeenCalledWith({ key: createdKey })
    expect(await storage.getObject({ key: createdKey })).toBeNull()
  })

  it('always retains object on ambiguous transaction outcome even if a reference check would return false, and destroys uncertain DB connections', async () => {
    const storage = createMemoryArticleCoverStorage()
    const putSpy = vi.spyOn(storage, 'putObject')
    const deleteSpy = vi.spyOn(storage, 'deleteObject')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const png = await makeSyntheticPng()

    try {
      const repository = {
        setCoverImage: vi.fn().mockRejectedValue(new ArticleTransactionOutcomeError(new Error('Connection reset'))),
        isCoverKeyReferenced: vi.fn().mockResolvedValue(false),
      }
      const service = createArticleService(repository, storage)

      await expect(
        service.uploadCover(10, 1, { file: { buffer: png }, version: 1, coverImageAlt: null }),
      ).rejects.toMatchObject({ status: 500, code: 'COVER_UPLOAD_OUTCOME_UNCERTAIN' })

      const createdKey = putSpy.mock.calls[0][0].key
      expect(repository.isCoverKeyReferenced).not.toHaveBeenCalled()
      expect(deleteSpy).not.toHaveBeenCalled()
      expect(await storage.getObject({ key: createdKey })).not.toBeNull()
      expect(warnSpy).toHaveBeenCalledWith('Article cover commit outcome uncertain; retaining object', {
        articleId: 1,
        phase: 'ambiguous_commit',
      })

      // Verify repository withTransaction destroys client on COMMIT failure instead of returning it to the pool.
      const fakeClient = {
        query: vi.fn(async sql => {
          if (sql === 'COMMIT') throw new Error('Network drop during COMMIT')
          if (String(sql).includes('FROM users')) return { rows: [{ id: 10, is_enabled: true }] }
          if (String(sql).includes('FROM doctor_profiles')) return { rows: [{ user_id: 10 }] }
          if (String(sql).includes('FROM doctor_verifications')) return { rows: [{ status: 'approved' }] }
          if (String(sql).includes('FOR UPDATE')) return { rows: [makePrivateArticleRow({ status: 'draft', version: 1 })] }
          return { rows: [{ id: 1 }] }
        }),
        release: vi.fn(),
      }
      const realRepo = createArticleRepository(() => ({ connect: async () => fakeClient }))
      await expect(
        realRepo.setCoverImage(10, 1, {
          version: 1,
          coverImageKey: 'articles/1/11111111-1111-1111-1111-111111111111.png',
          coverImageMime: 'image/png',
          coverImageSizeBytes: 100,
          coverImageAlt: null,
        }),
      ).rejects.toBeInstanceOf(ArticleTransactionOutcomeError)
      expect(fakeClient.release).toHaveBeenCalledWith(true)

      // Verify removeCover also surfaces controlled uncertain outcome error without calling deleteObject.
      const removeRepo = {
        removeCoverImage: vi.fn().mockRejectedValue(new ArticleTransactionOutcomeError(new Error('Commit timeout'))),
      }
      const removeService = createArticleService(removeRepo, storage)
      await expect(removeService.removeCover(10, 1, { version: 1 })).rejects.toMatchObject({
        status: 500,
        code: 'COVER_REMOVAL_OUTCOME_UNCERTAIN',
      })
      expect(warnSpy).toHaveBeenCalledWith('Article cover removal outcome uncertain', {
        articleId: 1,
        phase: 'ambiguous_commit',
      })
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('handles storage putObject failure, temp cleanupWarning, and post-commit deleteObject failure with sanitized logs', async () => {
    const png = await makeSyntheticPng()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const failingStorage = {
        isConfigured: true,
        putObject: vi.fn().mockRejectedValue(new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Disk full at /secret/path')),
      }
      const repoA = { setCoverImage: vi.fn() }
      const serviceA = createArticleService(repoA, failingStorage)

      await expect(
        serviceA.uploadCover(10, 1, { file: { buffer: png }, version: 1, coverImageAlt: null }),
      ).rejects.toMatchObject({ status: 503, code: 'COVER_STORAGE_UNAVAILABLE' })
      expect(repoA.setCoverImage).not.toHaveBeenCalled()

      // cleanupWarning and post-commit deleteObject failure must NOT fail the committed mutation.
      const warningStorage = {
        isConfigured: true,
        putObject: vi.fn().mockResolvedValue({ key: 'articles/1/new.png', sizeBytes: 100, cleanupWarning: true }),
        deleteObject: vi.fn().mockRejectedValue(new Error('EACCES /secret/old.png')),
      }
      const repoB = {
        setCoverImage: vi.fn().mockResolvedValue({
          article: makePrivateArticleRow({ cover_image_key: 'articles/1/new.png' }),
          previousCoverKey: 'articles/1/old.png',
        }),
        isCoverKeyReferenced: vi.fn().mockResolvedValue(false),
      }
      const serviceB = createArticleService(repoB, warningStorage)
      const result = await serviceB.uploadCover(10, 1, { file: { buffer: png }, version: 1, coverImageAlt: 'Alt' })

      expect(result.article.hasCoverImage).toBe(true)
      expect(warnSpy).toHaveBeenCalledWith('Article cover temp cleanup warning', { articleId: 1 })
      expect(warnSpy).toHaveBeenCalledWith('Article cover cleanup warning', {
        articleId: 1,
        phase: 'replace_cleanup',
      })
      for (const call of warnSpy.mock.calls) {
        const serialized = JSON.stringify(call)
        expect(serialized).not.toContain('/secret/')
        expect(serialized).not.toContain('old.png')
      }
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('rejects missing storage objects and MIME/size metadata mismatches without leaking internal details', async () => {
    const storage = createMemoryArticleCoverStorage()
    const key = 'articles/1/11111111-1111-1111-1111-111111111111.png'
    const png = await makeSyntheticPng()

    const missingRepo = {
      findPublicCoverById: vi.fn().mockResolvedValue({
        cover_image_key: key,
        cover_image_mime: 'image/png',
        cover_image_size_bytes: png.length,
      }),
    }
    const missingService = createArticleService(missingRepo, storage)
    await expect(missingService.getPublicCover(1)).rejects.toMatchObject({
      status: 404,
      code: 'COVER_IMAGE_NOT_FOUND',
    })

    await storage.putObject({ key, buffer: png, contentType: 'image/png' })

    const mismatchRepo = {
      findPublicCoverById: vi.fn().mockResolvedValue({
        cover_image_key: key,
        cover_image_mime: 'image/jpeg',
        cover_image_size_bytes: png.length,
      }),
    }
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const mismatchService = createArticleService(mismatchRepo, storage)
      await expect(mismatchService.getPublicCover(1)).rejects.toMatchObject({
        status: 500,
        code: 'COVER_IMAGE_CORRUPT',
      })

      const sizeMismatchRepo = {
        findPublicCoverById: vi.fn().mockResolvedValue({
          cover_image_key: key,
          cover_image_mime: 'image/png',
          cover_image_size_bytes: png.length + 10,
        }),
      }
      const sizeMismatchService = createArticleService(sizeMismatchRepo, storage)
      await expect(sizeMismatchService.getPublicCover(1)).rejects.toMatchObject({
        status: 500,
        code: 'COVER_IMAGE_CORRUPT',
      })
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('fails cover operations safely with 503 when production storage is unconfigured without breaking app startup or text routes', async () => {
    const prodStorage = resolveArticleCoverStorageFromEnv({ NODE_ENV: 'production', ARTICLE_COVER_STORAGE_DRIVER: 'local' })
    expect(prodStorage.isConfigured).toBe(false)

    const repository = {
      listCategories: vi.fn().mockResolvedValue([{ id: 1, slug: 'general-health', name_en: 'General Health', name_hi: 'सामान्य स्वास्थ्य', display_order: 1 }]),
      findPublicCoverById: vi.fn().mockResolvedValue({
        cover_image_key: 'articles/1/11111111-1111-1111-1111-111111111111.png',
        cover_image_mime: 'image/png',
        cover_image_size_bytes: 100,
      }),
      findForDoctor: vi.fn().mockResolvedValue(makePrivateArticleRow()),
    }
    const service = createArticleService(repository, prodStorage)
    const auth = {
      authenticate: vi.fn(),
      getSessionUser: vi.fn().mockResolvedValue({ id: 10, fullName: 'Dr. Prod', role: 'doctor', isEnabled: true }),
    }
    const app = createApp({
      articles: service,
      auth,
      sessionMiddleware: (req, _res, next) => {
        req.session = {
          userId: 10,
          csrfToken: 'b'.repeat(64),
          save: cb => cb?.(),
          destroy: cb => cb?.(),
        }
        next()
      },
    })

    const cats = await request(app).get('/api/articles/categories')
    expect(cats.status).toBe(200)

    const articleDetail = await request(app).get('/api/doctors/me/articles/1')
    expect(articleDetail.status).toBe(200)

    const png = await makeSyntheticPng()
    const uploadRes = await request(app)
      .post('/api/doctors/me/articles/1/cover')
      .set('X-CSRF-Token', 'b'.repeat(64))
      .field('version', '1')
      .attach('cover', png, 'cover.png')
    expect(uploadRes.status).toBe(503)
    expect(uploadRes.body.error.code).toBe('COVER_STORAGE_UNAVAILABLE')

    const deleteRes = await request(app)
      .delete('/api/doctors/me/articles/1/cover')
      .set('X-CSRF-Token', 'b'.repeat(64))
      .send({ version: 1 })
    expect(deleteRes.status).toBe(503)
    expect(deleteRes.body.error.code).toBe('COVER_STORAGE_UNAVAILABLE')

    const publicCoverRes = await request(app).get('/api/articles/1/cover')
    expect(publicCoverRes.status).toBe(503)
    expect(publicCoverRes.body.error.code).toBe('COVER_STORAGE_UNAVAILABLE')
  })

  it('rejects invalid upload concurrency config and keeps capacity occupied on disconnect during active processing without duplicate release', async () => {
    for (const badLimit of [0, -1, 1.5, '4', Number.NaN]) {
      expect(() => createInFlightUploadLimiter({ maxConcurrent: badLimit })).toThrow(TypeError)
    }

    const png = await makeSyntheticPng()
    let releaseUpload
    let uploadStarted
    const uploadStartedPromise = new Promise(resolve => {
      uploadStarted = resolve
    })
    const uploadGate = new Promise(resolve => {
      releaseUpload = resolve
    })
    let mode = 'deferred'

    const articles = {
      assertCoverUploadEligible: vi.fn().mockResolvedValue(undefined),
      uploadCover: vi.fn(async () => {
        if (mode === 'deferred') {
          uploadStarted()
          await uploadGate
          return { article: { id: 1, hasCoverImage: true } }
        }
        if (mode === 'fail') {
          throw new ArticleCoverStorageError('STORAGE_WRITE_FAILED', 'Simulated error')
        }
        return { article: { id: 1, hasCoverImage: true } }
      }),
    }
    const auth = {
      authenticate: vi.fn(),
      getSessionUser: vi.fn().mockResolvedValue({ id: 10, fullName: 'Dr. Limit', role: 'doctor', isEnabled: true }),
    }

    const app = createApp({
      articles,
      auth,
      maxConcurrentCoverUploads: 1,
      sessionMiddleware: (req, _res, next) => {
        req.session = {
          userId: 10,
          csrfToken: 'c'.repeat(64),
          save: cb => cb?.(),
          destroy: cb => cb?.(),
        }
        next()
      },
    })

    const server = app.listen(0)
    try {
      const { port } = server.address()
      const baseUrl = `http://127.0.0.1:${port}`

      // Start an upload, wait until service.uploadCover is actively running, then abruptly disconnect socket.
      const boundary = '----MedReachDisconnectBoundary'
      const multipartPayload = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="version"\r\n\r\n1\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="cover"; filename="cover.png"\r\nContent-Type: image/png\r\n\r\n`),
        png,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ])

      const activeSocketReq = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/doctors/me/articles/1/cover',
        method: 'POST',
        headers: {
          'X-CSRF-Token': 'c'.repeat(64),
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(multipartPayload.length),
        },
      })
      activeSocketReq.on('error', () => {})
      activeSocketReq.write(multipartPayload)
      activeSocketReq.end()

      await uploadStartedPromise
      activeSocketReq.destroy()
      await new Promise(resolve => setTimeout(resolve, 30))

      // Capacity must remain occupied while active processing is still running despite client disconnect.
      const busyAfterDisconnect = await request(baseUrl)
        .post('/api/doctors/me/articles/1/cover')
        .set('X-CSRF-Token', 'c'.repeat(64))
        .field('version', '1')
        .attach('cover', png, 'cover.png')
      expect(busyAfterDisconnect.status).toBe(503)
      expect(busyAfterDisconnect.body.error.code).toBe('COVER_UPLOAD_BUSY')

      // Complete deferred processing; capacity is released once.
      releaseUpload()
      await new Promise(resolve => setTimeout(resolve, 30))

      // Parser failure must release capacity cleanly.
      mode = 'ok'
      const parserFailure = await request(baseUrl)
        .post('/api/doctors/me/articles/1/cover')
        .set('X-CSRF-Token', 'c'.repeat(64))
        .send({ version: 1 })
      expect(parserFailure.status).toBe(400)

      // Service failure must release capacity cleanly.
      mode = 'fail'
      const serviceFailure = await request(baseUrl)
        .post('/api/doctors/me/articles/1/cover')
        .set('X-CSRF-Token', 'c'.repeat(64))
        .field('version', '1')
        .attach('cover', png, 'cover.png')
      expect(serviceFailure.status).toBe(500)

      // Subsequent valid upload succeeds without slot leak or duplicate release.
      mode = 'ok'
      const finalSuccess = await request(baseUrl)
        .post('/api/doctors/me/articles/1/cover')
        .set('X-CSRF-Token', 'c'.repeat(64))
        .field('version', '1')
        .attach('cover', png, 'cover.png')
      expect(finalSuccess.status).toBe(200)

      // Disconnect during multipart parsing: releases capacity once and never invokes uploadCover.
      const uploadCallsBeforeAbort = articles.uploadCover.mock.calls.length
      let enteredMultipart
      const enteredMultipartPromise = new Promise(resolve => {
        enteredMultipart = resolve
      })
      articles.assertCoverUploadEligible.mockImplementationOnce(async () => {
        enteredMultipart()
      })

      await new Promise(resolve => {
        const abortReq = http.request({
          hostname: '127.0.0.1',
          port,
          path: '/api/doctors/me/articles/1/cover',
          method: 'POST',
          headers: {
            'X-CSRF-Token': 'c'.repeat(64),
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            'Content-Length': '4096',
          },
        })
        abortReq.on('error', () => {})
        abortReq.write(`--${boundary}\r\nContent-Disposition: form-data; name="version"\r\n\r\n1\r\n`)
        enteredMultipartPromise.then(() => {
          setImmediate(() => {
            abortReq.destroy()
            resolve()
          })
        })
      })

      await vi.waitFor(async () => {
        const afterMultipartAbort = await request(baseUrl)
          .post('/api/doctors/me/articles/1/cover')
          .set('X-CSRF-Token', 'c'.repeat(64))
          .field('version', '1')
          .attach('cover', png, 'cover.png')
        expect(afterMultipartAbort.status).toBe(200)
      })
      expect(articles.uploadCover.mock.calls.length).toBe(uploadCallsBeforeAbort + 1)
    } finally {
      await new Promise(resolve => server.close(resolve))
    }
  })
})
