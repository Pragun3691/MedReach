import { serializeLegacyBigintId } from '../lib/marketplace-ids.js'
import { env } from '../config/env.js'
import {
  ArticleDataError,
  ArticleTransactionOutcomeError,
  articleRepository,
} from '../data-access/article.repository.js'
import { AppError } from '../errors/app-error.js'
import {
  ArticleCoverStorageError,
  generateArticleCoverKey,
  resolveArticleCoverStorageFromEnv,
} from '../storage/article-cover.storage.js'
import { validateAndNormalizeCoverImage } from '../validation/article-cover-image.js'
import {
  adminArticleListQuerySchema,
  adminCoverQuerySchema,
  articleIdSchema,
  completeArticleSchema,
  createDraftArticleSchema,
  doctorArticleListQuerySchema,
  moderationReasonSchema,
  publicArticleListQuerySchema,
  publicCoverQuerySchema,
  updateArticleSchema,
  versionedArticleActionSchema,
} from '../validation/article.schemas.js'

const dataErrorMap = {
  ADMIN_FORBIDDEN: [403, 'ROLE_FORBIDDEN', 'An enabled Admin account is required.'],
  DOCTOR_FORBIDDEN: [403, 'ROLE_FORBIDDEN', 'An enabled Doctor account is required.'],
  ACCOUNT_DISABLED: [403, 'ACCOUNT_DISABLED', 'This account is disabled.'],
  DOCTOR_NOT_APPROVED: [403, 'DOCTOR_NOT_APPROVED', 'Only approved Doctors can manage articles.'],
  DOCTOR_UNAVAILABLE: [409, 'DOCTOR_UNAVAILABLE', 'The author Doctor account is unavailable or unapproved.'],
  INVALID_CATEGORY: [400, 'INVALID_CATEGORY', 'Selected article category does not exist.'],
  COVER_ALT_REQUIRES_IMAGE: [400, 'COVER_ALT_REQUIRES_IMAGE', 'Image alternative text requires a cover image.'],
  ARTICLE_NOT_FOUND: [404, 'ARTICLE_NOT_FOUND', 'Article not found.'],
  REVISION_NOT_FOUND: [404, 'REVISION_NOT_FOUND', 'Article revision not found.'],
  ARTICLE_CONFLICT: [409, 'ARTICLE_CONFLICT', 'This article has changed or cannot undergo that action. Reload its latest status.'],
  REVISION_STATE_INVALID: [409, 'REVISION_STATE_INVALID', 'Article revision history is inconsistent for this action.'],
}

function translateArticleError(error) {
  if (!(error instanceof ArticleDataError)) throw error
  const mapped = dataErrorMap[error.code]
  if (mapped) {
    const [status, code, message] = mapped
    throw new AppError(status, code, message, error.details)
  }
  throw error
}

function mapCategory(row) {
  if (!row.category_id) return null
  return {
    id: Number(row.category_id),
    slug: row.category_slug,
    nameEn: row.category_name_en,
    nameHi: row.category_name_hi,
  }
}

function mapPublicArticle(row, { includeBody = false } = {}) {
  return {
    id: Number(row.id),
    language: row.language,
    title: row.title,
    summary: row.summary,
    ...(includeBody ? { bodyMarkdown: row.body_markdown } : {}),
    hasCoverImage: Boolean(row.cover_image_key),
    coverImageAlt: row.cover_image_alt ?? null,
    category: mapCategory(row),
    author: {
      id: serializeLegacyBigintId(row.author_doctor_id),
      fullName: row.author_full_name,
      qualification: row.author_qualification,
      isDemoAuthor: Boolean(row.author_is_demo_author),
      specializations: (row.author_specializations ?? []).map(item => ({
        id: Number(item.id),
        name: item.name,
      })),
    },
    publishedAt: row.published_at,
    updatedAt: row.updated_at,
    ...(includeBody ? { publishedRevisionNumber: Number(row.published_revision_number) } : {}),
  }
}

function mapPrivateArticle(row) {
  return {
    id: Number(row.id),
    authorDoctorId: serializeLegacyBigintId(row.author_doctor_id),
    author: {
      id: serializeLegacyBigintId(row.author_doctor_id),
      fullName: row.author_full_name,
      qualification: row.author_qualification,
      isEnabled: Boolean(row.author_is_enabled),
      verificationStatus: row.author_verification_status ?? 'missing_credentials',
    },
    category: mapCategory(row),
    language: row.language,
    title: row.title,
    summary: row.summary,
    bodyMarkdown: row.body_markdown,
    hasCoverImage: Boolean(row.cover_image_key),
    coverImageMime: row.cover_image_mime ?? null,
    coverImageSizeBytes: row.cover_image_size_bytes === null ? null : Number(row.cover_image_size_bytes),
    coverImageAlt: row.cover_image_alt ?? null,
    status: row.status,
    version: Number(row.version),
    publishedRevisionNumber: row.published_revision_number === null ? null : Number(row.published_revision_number),
    rejectionReason: row.rejection_reason ?? null,
    archiveReason: row.archive_reason ?? null,
    submittedAt: row.submitted_at ?? null,
    reviewedByUserId: row.reviewed_by_user_id === null ? null : serializeLegacyBigintId(row.reviewed_by_user_id),
    reviewedAt: row.reviewed_at ?? null,
    publishedAt: row.published_at ?? null,
    lastEditedAfterPublishAt: row.last_edited_after_publish_at ?? null,
    archivedByUserId: row.archived_by_user_id === null ? null : serializeLegacyBigintId(row.archived_by_user_id),
    archivedAt: row.archived_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapRevision(row) {
  return {
    id: Number(row.id),
    articleId: Number(row.article_id),
    revisionNumber: Number(row.revision_number),
    articleVersion: Number(row.article_version),
    category: mapCategory(row),
    language: row.language,
    title: row.title,
    summary: row.summary,
    bodyMarkdown: row.body_markdown,
    hasCoverImage: Boolean(row.cover_image_key),
    coverImageMime: row.cover_image_mime ?? null,
    coverImageSizeBytes: row.cover_image_size_bytes === null ? null : Number(row.cover_image_size_bytes),
    coverImageAlt: row.cover_image_alt ?? null,
    changeType: row.change_type,
    createdByUserId: serializeLegacyBigintId(row.created_by_user_id),
    createdByName: row.created_by_name,
    createdAt: row.created_at,
  }
}

function mapModerationEvent(row) {
  return {
    id: Number(row.id),
    articleId: Number(row.article_id),
    revisionId: Number(row.revision_id),
    revisionNumber: Number(row.revision_number),
    articleVersion: Number(row.article_version),
    action: row.action,
    fromStatus: row.from_status,
    toStatus: row.to_status,
    reason: row.reason ?? null,
    actorUserId: serializeLegacyBigintId(row.actor_user_id),
    actorName: row.actor_name,
    actorRole: row.actor_role,
    createdAt: row.created_at,
  }
}

function mergeArticleFields(current, patch) {
  return {
    categoryId: Object.hasOwn(patch, 'categoryId')
      ? patch.categoryId
      : (current.category_id === null ? null : Number(current.category_id)),
    language: Object.hasOwn(patch, 'language') ? patch.language : current.language,
    title: Object.hasOwn(patch, 'title') ? patch.title : current.title,
    summary: Object.hasOwn(patch, 'summary') ? patch.summary : current.summary,
    bodyMarkdown: Object.hasOwn(patch, 'bodyMarkdown') ? patch.bodyMarkdown : current.body_markdown,
    coverImageAlt: Object.hasOwn(patch, 'coverImageAlt') ? patch.coverImageAlt : (current.cover_image_alt ?? null),
  }
}

function validateCompleteArticleRow(row) {
  completeArticleSchema.parse({
    categoryId: row.category_id === null ? null : Number(row.category_id),
    language: row.language,
    title: row.title,
    summary: row.summary,
    bodyMarkdown: row.body_markdown,
    coverImageAlt: row.cover_image_alt ?? null,
  })
}

const ALLOWED_COVER_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function logSanitizedCoverWarning(event, meta = {}) {
  console.warn(event, meta)
}

function assertCoverStorageConfigured(coverStorage) {
  if (!coverStorage || coverStorage.isConfigured === false) {
    throw new AppError(
      503,
      'COVER_STORAGE_UNAVAILABLE',
      'Cover image storage is not configured for this environment.',
    )
  }
}

function translateStorageError(error) {
  if (error instanceof ArticleCoverStorageError) {
    if (error.code === 'PRODUCTION_STORAGE_UNCONFIGURED') {
      throw new AppError(
        503,
        'COVER_STORAGE_UNAVAILABLE',
        'Cover image storage is not configured for this environment.',
      )
    }
    throw new AppError(
      503,
      'COVER_STORAGE_UNAVAILABLE',
      'Cover image storage is temporarily unavailable.',
    )
  }
  throw error
}

async function cleanupUnreferencedCoverKey(repository, coverStorage, key, context) {
  if (!key) return
  try {
    const referenced = await repository.isCoverKeyReferenced(key)
    if (!referenced) {
      await coverStorage.deleteObject({ key })
    }
  } catch {
    logSanitizedCoverWarning('Article cover cleanup warning', context)
  }
}

async function fetchVerifiedCoverObject(coverStorage, coverRow, { missingError }) {
  if (!coverRow || !coverRow.cover_image_key) {
    throw missingError
  }
  assertCoverStorageConfigured(coverStorage)

  let stored
  try {
    stored = await coverStorage.getObject({ key: coverRow.cover_image_key })
  } catch (error) {
    if (error instanceof ArticleCoverStorageError && error.code === 'PRODUCTION_STORAGE_UNCONFIGURED') {
      throw new AppError(
        503,
        'COVER_STORAGE_UNAVAILABLE',
        'Cover image storage is not configured for this environment.',
      )
    }
    logSanitizedCoverWarning('Article cover read failure', {
      reason: error instanceof ArticleCoverStorageError ? error.code : 'STORAGE_READ_FAILED',
    })
    throw new AppError(500, 'COVER_IMAGE_UNAVAILABLE', 'Cover image could not be retrieved.')
  }

  if (!stored) {
    throw new AppError(404, 'COVER_IMAGE_NOT_FOUND', 'Cover image not found.')
  }

  const expectedSize = Number(coverRow.cover_image_size_bytes)
  if (
    !ALLOWED_COVER_MIMES.has(stored.contentType)
    || stored.contentType !== coverRow.cover_image_mime
    || stored.sizeBytes !== expectedSize
    || !Buffer.isBuffer(stored.buffer)
    || stored.buffer.length !== expectedSize
  ) {
    logSanitizedCoverWarning('Article cover integrity mismatch', {
      expectedMime: coverRow.cover_image_mime,
    })
    throw new AppError(500, 'COVER_IMAGE_CORRUPT', 'Stored cover image failed integrity verification.')
  }

  return stored
}

export function createArticleService(
  repository = articleRepository,
  coverStorage = resolveArticleCoverStorageFromEnv(env),
) {
  return {
    async listCategories() {
      const rows = await repository.listCategories()
      return {
        items: rows.map(row => ({
          id: Number(row.id),
          slug: row.slug,
          nameEn: row.name_en,
          nameHi: row.name_hi,
          displayOrder: Number(row.display_order),
        })),
      }
    },

    async listPublic(rawQuery = {}) {
      const query = publicArticleListQuerySchema.parse(rawQuery)
      const result = await repository.listPublic(query)
      return {
        items: result.rows.map(row => mapPublicArticle(row, { includeBody: false })),
        total: result.total,
        limit: query.limit,
        offset: query.offset,
      }
    },

    async getPublicById(rawId) {
      const articleId = articleIdSchema.parse(rawId)
      const row = await repository.findPublicById(articleId)
      if (!row) {
        throw new AppError(404, 'ARTICLE_NOT_FOUND', 'Article not found.')
      }
      return { article: mapPublicArticle(row, { includeBody: true }) }
    },

    async createDraft(doctorId, rawInput = {}) {
      const input = createDraftArticleSchema.parse(rawInput)
      try {
        const row = await repository.createDraft(doctorId, input)
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async listForDoctor(doctorId, rawQuery = {}) {
      const query = doctorArticleListQuerySchema.parse(rawQuery)
      try {
        const result = await repository.listForDoctor(doctorId, query)
        return {
          items: result.rows.map(mapPrivateArticle),
          hasMore: result.hasMore,
        }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async getForDoctor(doctorId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      try {
        const row = await repository.findForDoctor(doctorId, articleId)
        if (!row) {
          throw new AppError(404, 'ARTICLE_NOT_FOUND', 'Article not found.')
        }
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async update(doctorId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const patch = updateArticleSchema.parse(rawInput)

      try {
        const row = await repository.update(doctorId, articleId, {
          version: patch.version,
          applyDraftPatch: current => mergeArticleFields(current, patch),
          applyPublishedPatch: current => completeArticleSchema.parse(mergeArticleFields(current, patch)),
        })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async submit(doctorId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version } = versionedArticleActionSchema.parse(rawInput)

      try {
        const row = await repository.submit(doctorId, articleId, {
          version,
          validateComplete: validateCompleteArticleRow,
        })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async withdraw(doctorId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version } = versionedArticleActionSchema.parse(rawInput)

      try {
        const row = await repository.withdraw(doctorId, articleId, { version })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async listForAdmin(adminUserId, rawQuery = {}) {
      const query = adminArticleListQuerySchema.parse(rawQuery)
      try {
        const result = await repository.listForAdmin(adminUserId, query)
        return {
          items: result.rows.map(mapPrivateArticle),
          hasMore: result.hasMore,
        }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async getForAdmin(adminUserId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      try {
        const row = await repository.findForAdmin(adminUserId, articleId)
        if (!row) {
          throw new AppError(404, 'ARTICLE_NOT_FOUND', 'Article not found.')
        }
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async approve(adminUserId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version } = versionedArticleActionSchema.parse(rawInput)

      try {
        const row = await repository.approve(adminUserId, articleId, { version })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async reject(adminUserId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version, reason } = moderationReasonSchema.parse(rawInput)

      try {
        const row = await repository.reject(adminUserId, articleId, { version, reason })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async archive(adminUserId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version, reason } = moderationReasonSchema.parse(rawInput)

      try {
        const row = await repository.archive(adminUserId, articleId, { version, reason })
        return { article: mapPrivateArticle(row) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async listRevisionsForAdmin(adminUserId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      try {
        const rows = await repository.listRevisionsForAdmin(adminUserId, articleId)
        return { revisions: rows.map(mapRevision) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async listModerationEventsForAdmin(adminUserId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      try {
        const rows = await repository.listModerationEventsForAdmin(adminUserId, articleId)
        return { events: rows.map(mapModerationEvent) }
      } catch (error) {
        translateArticleError(error)
      }
    },

    async assertCoverUploadEligible(doctorId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      assertCoverStorageConfigured(coverStorage)
      try {
        await repository.checkCoverUploadEligibility(doctorId, articleId)
      } catch (error) {
        translateArticleError(error)
      }
    },

    async uploadCover(doctorId, rawId, { file, version, coverImageAlt = null }) {
      const articleId = articleIdSchema.parse(rawId)
      assertCoverStorageConfigured(coverStorage)

      const normalized = await validateAndNormalizeCoverImage(file.buffer)
      const newKey = generateArticleCoverKey({ articleId, extension: normalized.extension })

      let putResult
      try {
        putResult = await coverStorage.putObject({
          key: newKey,
          buffer: normalized.buffer,
          contentType: normalized.mimeType,
        })
      } catch (error) {
        translateStorageError(error)
      }

      if (putResult?.cleanupWarning) {
        logSanitizedCoverWarning('Article cover temp cleanup warning', { articleId })
      }

      let txResult
      try {
        txResult = await repository.setCoverImage(doctorId, articleId, {
          version,
          coverImageKey: newKey,
          coverImageMime: normalized.mimeType,
          coverImageSizeBytes: normalized.sizeBytes,
          coverImageAlt: coverImageAlt ?? null,
        })
      } catch (error) {
        if (error instanceof ArticleTransactionOutcomeError) {
          logSanitizedCoverWarning('Article cover commit outcome uncertain; retaining object', {
            articleId,
            phase: 'ambiguous_commit',
          })
          throw new AppError(
            500,
            'COVER_UPLOAD_OUTCOME_UNCERTAIN',
            'Unable to confirm cover image update. Reload the article and try again.',
          )
        }
        try {
          await coverStorage.deleteObject({ key: newKey })
        } catch {
          logSanitizedCoverWarning('Article cover rollback cleanup warning', { articleId })
        }
        translateArticleError(error)
      }

      if (txResult.previousCoverKey && txResult.previousCoverKey !== newKey) {
        await cleanupUnreferencedCoverKey(repository, coverStorage, txResult.previousCoverKey, {
          articleId,
          phase: 'replace_cleanup',
        })
      }

      return { article: mapPrivateArticle(txResult.article) }
    },

    async removeCover(doctorId, rawId, rawInput) {
      const articleId = articleIdSchema.parse(rawId)
      const { version } = versionedArticleActionSchema.parse(rawInput)
      assertCoverStorageConfigured(coverStorage)

      let txResult
      try {
        txResult = await repository.removeCoverImage(doctorId, articleId, { version })
      } catch (error) {
        if (error instanceof ArticleTransactionOutcomeError) {
          logSanitizedCoverWarning('Article cover removal outcome uncertain', {
            articleId,
            phase: 'ambiguous_commit',
          })
          throw new AppError(
            500,
            'COVER_REMOVAL_OUTCOME_UNCERTAIN',
            'Unable to confirm cover image removal. Reload the article and try again.',
          )
        }
        translateArticleError(error)
      }

      if (txResult.removed && txResult.previousCoverKey) {
        await cleanupUnreferencedCoverKey(repository, coverStorage, txResult.previousCoverKey, {
          articleId,
          phase: 'remove_cleanup',
        })
      }

      return { article: mapPrivateArticle(txResult.article) }
    },

    async getCoverForDoctor(doctorId, rawId) {
      const articleId = articleIdSchema.parse(rawId)
      let row
      try {
        row = await repository.findCoverForDoctor(doctorId, articleId)
      } catch (error) {
        translateArticleError(error)
      }
      if (!row) {
        throw new AppError(404, 'ARTICLE_NOT_FOUND', 'Article not found.')
      }
      return fetchVerifiedCoverObject(coverStorage, row, {
        missingError: new AppError(404, 'COVER_IMAGE_NOT_FOUND', 'Cover image not found.'),
      })
    },

    async getCoverForAdmin(adminUserId, rawId, rawQuery = {}) {
      const articleId = articleIdSchema.parse(rawId)
      const { revisionNumber } = adminCoverQuerySchema.parse(rawQuery)
      let row
      try {
        row = await repository.findCoverForAdmin(adminUserId, articleId, { revisionNumber })
      } catch (error) {
        translateArticleError(error)
      }
      return fetchVerifiedCoverObject(coverStorage, row, {
        missingError: new AppError(404, 'COVER_IMAGE_NOT_FOUND', 'Cover image not found.'),
      })
    },

    async getPublicCover(rawId, rawQuery = {}) {
      const articleId = articleIdSchema.parse(rawId)
      publicCoverQuerySchema.parse(rawQuery)
      const row = await repository.findPublicCoverById(articleId)
      return fetchVerifiedCoverObject(coverStorage, row, {
        missingError: new AppError(404, 'COVER_IMAGE_NOT_FOUND', 'Cover image not found.'),
      })
    },
  }
}

export const articleService = createArticleService()
