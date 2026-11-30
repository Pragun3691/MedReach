import { sameBigintId } from '../lib/marketplace-ids.js'
import { getPool } from '../db/pool.js'

export class ArticleDataError extends Error {
  constructor(code, details = null) {
    super(code)
    this.name = 'ArticleDataError'
    this.code = code
    this.details = details
  }
}

export class ArticleTransactionOutcomeError extends Error {
  constructor(cause) {
    super('Database transaction outcome is ambiguous.')
    this.name = 'ArticleTransactionOutcomeError'
    this.cause = cause
  }
}

const DEMO_AUTHOR_EMAIL = 'demo.healthhub.doctor@medreach.example.test'

const publicAuthorRule = `
  u.role = 'doctor'
  AND u.is_enabled = TRUE
  AND dv.status = 'approved'
`

const publicArticleSelect = `
  SELECT
    a.id,
    a.author_doctor_id,
    a.published_at,
    a.updated_at,
    a.published_revision_number,
    ar.language,
    ar.title,
    ar.summary,
    ar.body_markdown,
    ar.cover_image_key,
    ar.cover_image_alt,
    c.id AS category_id,
    c.slug AS category_slug,
    c.name_en AS category_name_en,
    c.name_hi AS category_name_hi,
    u.full_name AS author_full_name,
    (u.email = '${DEMO_AUTHOR_EMAIL}') AS author_is_demo_author,
    dp.qualification AS author_qualification,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('id', sp.id, 'name', sp.name)
        ORDER BY sp.name
      )
      FROM doctor_specializations ds
      JOIN specializations sp ON sp.id = ds.specialization_id
      WHERE ds.doctor_id = u.id
    ), '[]'::jsonb) AS author_specializations
  FROM health_articles a
  JOIN article_revisions ar
    ON ar.article_id = a.id
   AND ar.revision_number = a.published_revision_number
  JOIN article_categories c ON c.id = ar.category_id
  JOIN users u ON u.id = a.author_doctor_id
  JOIN doctor_profiles dp ON dp.user_id = u.id
  JOIN doctor_verifications dv ON dv.doctor_id = u.id
`

const privateArticleSelect = `
  SELECT
    a.*,
    c.slug AS category_slug,
    c.name_en AS category_name_en,
    c.name_hi AS category_name_hi,
    u.full_name AS author_full_name,
    u.is_enabled AS author_is_enabled,
    dp.qualification AS author_qualification,
    dv.status AS author_verification_status
  FROM health_articles a
  LEFT JOIN article_categories c ON c.id = a.category_id
  JOIN users u ON u.id = a.author_doctor_id AND u.role = 'doctor'
  JOIN doctor_profiles dp ON dp.user_id = u.id
  LEFT JOIN doctor_verifications dv ON dv.doctor_id = u.id
`

async function withTransaction(databaseProvider, work) {
  const client = await databaseProvider().connect()
  let destroyClient = false

  try {
    await client.query('BEGIN')
    const result = await work(client)
    try {
      await client.query('COMMIT')
    } catch (commitError) {
      destroyClient = true
      throw new ArticleTransactionOutcomeError(commitError)
    }
    return result
  } catch (error) {
    if (error instanceof ArticleTransactionOutcomeError) {
      throw error
    }
    try {
      await client.query('ROLLBACK')
    } catch {
      destroyClient = true
    }
    throw error
  } finally {
    client.release(destroyClient)
  }
}

// Lock hierarchy: users -> doctor_profiles -> doctor_verifications -> health_articles
// Matches verification.repository.js and availability.repository.js to prevent deadlocks.
async function requireEnabledAdmin(client, adminUserId) {
  const result = await client.query(
    `SELECT id FROM users WHERE id = $1 AND role = 'admin' AND is_enabled = TRUE FOR SHARE`,
    [adminUserId],
  )
  if (!result.rows[0]) {
    throw new ArticleDataError('ADMIN_FORBIDDEN')
  }
}

async function requireEligibleDoctor(client, doctorUserId, { unavailableError = null } = {}) {
  const userResult = await client.query(
    `SELECT id, is_enabled FROM users WHERE id = $1 AND role = 'doctor' FOR SHARE`,
    [doctorUserId],
  )
  const user = userResult.rows[0]

  if (!user) {
    throw new ArticleDataError(unavailableError ?? 'DOCTOR_FORBIDDEN')
  }

  if (!user.is_enabled) {
    throw new ArticleDataError(unavailableError ?? 'ACCOUNT_DISABLED')
  }

  const profileResult = await client.query(
    `SELECT user_id FROM doctor_profiles WHERE user_id = $1 FOR SHARE`,
    [doctorUserId],
  )
  if (!profileResult.rows[0]) {
    throw new ArticleDataError(unavailableError ?? 'DOCTOR_NOT_APPROVED')
  }

  const verificationResult = await client.query(
    `SELECT status FROM doctor_verifications WHERE doctor_id = $1 FOR SHARE`,
    [doctorUserId],
  )
  const verification = verificationResult.rows[0]

  if (!verification || verification.status !== 'approved') {
    throw new ArticleDataError(unavailableError ?? 'DOCTOR_NOT_APPROVED')
  }
}

async function assertCategoryExists(client, categoryId) {
  if (categoryId === null || categoryId === undefined) return
  const result = await client.query('SELECT id FROM article_categories WHERE id = $1', [categoryId])
  if (!result.rows[0]) {
    throw new ArticleDataError('INVALID_CATEGORY')
  }
}

function revisionContentMatchesArticle(revision, article) {
  return Boolean(
    revision
    && Number(revision.category_id) === Number(article.category_id)
    && revision.language === article.language
    && revision.title === article.title
    && revision.summary === article.summary
    && revision.body_markdown === article.body_markdown
    && (revision.cover_image_key ?? null) === (article.cover_image_key ?? null)
    && (revision.cover_image_mime ?? null) === (article.cover_image_mime ?? null)
    && (revision.cover_image_size_bytes ?? null) === (article.cover_image_size_bytes ?? null)
    && (revision.cover_image_alt ?? null) === (article.cover_image_alt ?? null),
  )
}

function submittedRevisionMatchesArticle(revision, article) {
  return revisionContentMatchesArticle(revision, article)
    && Number(revision.article_version) === Number(article.version)
}

async function insertRevision(client, article, { changeType, articleVersion, actorUserId }) {
  const maxResult = await client.query(
    `SELECT COALESCE(MAX(revision_number), 0)::int AS max_revision
     FROM article_revisions
     WHERE article_id = $1`,
    [article.id],
  )
  const revisionNumber = maxResult.rows[0].max_revision + 1

  const inserted = await client.query(
    `INSERT INTO article_revisions (
       article_id, revision_number, article_version, category_id, language,
       title, summary, body_markdown, cover_image_key, cover_image_mime,
       cover_image_size_bytes, cover_image_alt, change_type, created_by_user_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING *`,
    [
      article.id,
      revisionNumber,
      articleVersion,
      article.category_id,
      article.language,
      article.title,
      article.summary,
      article.body_markdown,
      article.cover_image_key ?? null,
      article.cover_image_mime ?? null,
      article.cover_image_size_bytes ?? null,
      article.cover_image_alt ?? null,
      changeType,
      actorUserId,
    ],
  )
  return inserted.rows[0]
}

async function insertModerationEvent(client, {
  articleId,
  revisionId,
  articleVersion,
  action,
  fromStatus,
  toStatus,
  reason = null,
  actorUserId,
}) {
  const result = await client.query(
    `INSERT INTO article_moderation_events (
       article_id, revision_id, article_version, action,
       from_status, to_status, reason, actor_user_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING *`,
    [articleId, revisionId, articleVersion, action, fromStatus, toStatus, reason, actorUserId],
  )
  return result.rows[0]
}

async function fetchPrivateArticle(client, articleId) {
  const result = await client.query(`${privateArticleSelect} WHERE a.id = $1`, [articleId])
  return result.rows[0] ?? null
}

async function fetchLatestSubmittedRevision(client, articleId) {
  const result = await client.query(
    `SELECT * FROM article_revisions
     WHERE article_id = $1 AND change_type = 'submitted'
     ORDER BY revision_number DESC
     LIMIT 1`,
    [articleId],
  )
  return result.rows[0] ?? null
}

async function fetchRevisionByNumber(client, articleId, revisionNumber) {
  if (revisionNumber === null || revisionNumber === undefined) return null
  const result = await client.query(
    `SELECT * FROM article_revisions
     WHERE article_id = $1 AND revision_number = $2`,
    [articleId, revisionNumber],
  )
  return result.rows[0] ?? null
}

export function createArticleRepository(databaseProvider = getPool) {
  return {
    async listCategories() {
      const result = await databaseProvider().query(
        `SELECT id, slug, name_en, name_hi, display_order
         FROM article_categories
         ORDER BY display_order ASC, id ASC`,
      )
      return result.rows
    },

    async listPublic({ q, category, language, authorId, limit, offset }) {
      const conditions = ["a.status = 'published'", publicAuthorRule]
      const values = []

      function addValue(value) {
        values.push(value)
        return `$${values.length}`
      }

      if (q) {
        const placeholder = addValue(q)
        conditions.push(
          `(strpos(lower(ar.title), lower(${placeholder})) > 0 OR strpos(lower(ar.summary), lower(${placeholder})) > 0)`,
        )
      }
      if (category) {
        const placeholder = addValue(category)
        conditions.push(`c.slug = ${placeholder}`)
      }
      if (language) {
        const placeholder = addValue(language)
        conditions.push(`ar.language = ${placeholder}`)
      }
      if (authorId !== undefined) {
        const placeholder = addValue(authorId)
        conditions.push(`a.author_doctor_id = ${placeholder}`)
      }

      const whereSql = conditions.map(condition => `(${condition})`).join(' AND ')
      const database = databaseProvider()

      const countResult = await database.query(
        `SELECT COUNT(*)::int AS total
         FROM health_articles a
         JOIN article_revisions ar
           ON ar.article_id = a.id
          AND ar.revision_number = a.published_revision_number
         JOIN article_categories c ON c.id = ar.category_id
         JOIN users u ON u.id = a.author_doctor_id
         JOIN doctor_profiles dp ON dp.user_id = u.id
         JOIN doctor_verifications dv ON dv.doctor_id = u.id
         WHERE ${whereSql}`,
        values,
      )

      const limitPlaceholder = `$${values.length + 1}`
      const offsetPlaceholder = `$${values.length + 2}`
      const rowsResult = await database.query(
        `${publicArticleSelect}
         WHERE ${whereSql}
         ORDER BY a.published_at DESC, a.id DESC
         LIMIT ${limitPlaceholder}
         OFFSET ${offsetPlaceholder}`,
        [...values, limit, offset],
      )

      return {
        rows: rowsResult.rows,
        total: Number(countResult.rows[0].total),
      }
    },

    async findPublicById(articleId) {
      const result = await databaseProvider().query(
        `${publicArticleSelect}
         WHERE a.id = $1
           AND a.status = 'published'
           AND ${publicAuthorRule}`,
        [articleId],
      )
      return result.rows[0] ?? null
    },

    async createDraft(doctorId, input) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)
        await assertCategoryExists(client, input.categoryId)

        const inserted = await client.query(
          `INSERT INTO health_articles (
             author_doctor_id, category_id, language, title, summary, body_markdown, status
           ) VALUES ($1, $2, $3, $4, $5, $6, 'draft')
           RETURNING id`,
          [
            doctorId,
            input.categoryId,
            input.language,
            input.title,
            input.summary,
            input.bodyMarkdown,
          ],
        )

        return fetchPrivateArticle(client, inserted.rows[0].id)
      })
    },

    async listForDoctor(doctorId, { status, limit, offset }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const values = [doctorId]
        const conditions = ['a.author_doctor_id = $1']

        if (status) {
          values.push(status)
          conditions.push(`a.status = $${values.length}`)
        }

        const result = await client.query(
          `${privateArticleSelect}
           WHERE ${conditions.join(' AND ')}
           ORDER BY a.updated_at DESC, a.id DESC
           LIMIT $${values.length + 1}
           OFFSET $${values.length + 2}`,
          [...values, limit + 1, offset],
        )

        return {
          rows: result.rows.slice(0, limit),
          hasMore: result.rows.length > limit,
        }
      })
    },

    async findForDoctor(doctorId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const result = await client.query(
          `${privateArticleSelect}
           WHERE a.id = $1 AND a.author_doctor_id = $2`,
          [articleId, doctorId],
        )
        return result.rows[0] ?? null
      })
    },

    async update(doctorId, articleId, { version, applyDraftPatch, applyPublishedPatch }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current || !sameBigintId(current.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        if (['draft', 'rejected'].includes(current.status)) {
          const next = applyDraftPatch(current)
          if (next.coverImageAlt !== null && !current.cover_image_key) {
            throw new ArticleDataError('COVER_ALT_REQUIRES_IMAGE')
          }
          await assertCategoryExists(client, next.categoryId)

          const updated = await client.query(
            `UPDATE health_articles
             SET category_id = $2,
                 language = $3,
                 title = $4,
                 summary = $5,
                 body_markdown = $6,
                 cover_image_alt = $7,
                 version = version + 1,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $8
             RETURNING id`,
            [
              articleId,
              next.categoryId,
              next.language,
              next.title,
              next.summary,
              next.bodyMarkdown,
              next.coverImageAlt,
              version,
            ],
          )
          if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')
          return fetchPrivateArticle(client, articleId)
        }

        if (current.status === 'published') {
          const currentPublishedRevision = await fetchRevisionByNumber(
            client,
            articleId,
            current.published_revision_number,
          )
          if (!revisionContentMatchesArticle(currentPublishedRevision, current)) {
            throw new ArticleDataError('REVISION_STATE_INVALID')
          }

          const next = applyPublishedPatch(current)
          if (next.coverImageAlt !== null && !current.cover_image_key) {
            throw new ArticleDataError('COVER_ALT_REQUIRES_IMAGE')
          }
          await assertCategoryExists(client, next.categoryId)

          const nextVersion = Number(current.version) + 1
          const nextArticleSnapshot = {
            ...current,
            category_id: next.categoryId,
            language: next.language,
            title: next.title,
            summary: next.summary,
            body_markdown: next.bodyMarkdown,
            cover_image_alt: next.coverImageAlt,
          }

          const revision = await insertRevision(client, nextArticleSnapshot, {
            changeType: 'published_edit',
            articleVersion: nextVersion,
            actorUserId: doctorId,
          })

          const updated = await client.query(
            `UPDATE health_articles
             SET category_id = $2,
                 language = $3,
                 title = $4,
                 summary = $5,
                 body_markdown = $6,
                 cover_image_alt = $7,
                 published_revision_number = $8,
                 last_edited_after_publish_at = current_timestamp,
                 version = $9,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $10
             RETURNING id`,
            [
              articleId,
              next.categoryId,
              next.language,
              next.title,
              next.summary,
              next.bodyMarkdown,
              next.coverImageAlt,
              revision.revision_number,
              nextVersion,
              version,
            ],
          )
          if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

          await insertModerationEvent(client, {
            articleId,
            revisionId: revision.id,
            articleVersion: nextVersion,
            action: 'published_edit',
            fromStatus: 'published',
            toStatus: 'published',
            actorUserId: doctorId,
          })

          return fetchPrivateArticle(client, articleId)
        }

        throw new ArticleDataError('ARTICLE_CONFLICT')
      })
    },

    async submit(doctorId, articleId, { version, validateComplete }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current || !sameBigintId(current.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (!['draft', 'rejected'].includes(current.status) || Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        validateComplete(current)

        const nextVersion = Number(current.version) + 1
        const updated = await client.query(
          `UPDATE health_articles
           SET status = 'pending_review',
               rejection_reason = NULL,
               reviewed_by_user_id = NULL,
               reviewed_at = NULL,
               submitted_at = current_timestamp,
               version = $2,
               updated_at = current_timestamp
           WHERE id = $1 AND version = $3
           RETURNING *`,
          [articleId, nextVersion, version],
        )
        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        const revision = await insertRevision(client, updated.rows[0], {
          changeType: 'submitted',
          articleVersion: nextVersion,
          actorUserId: doctorId,
        })

        await insertModerationEvent(client, {
          articleId,
          revisionId: revision.id,
          articleVersion: nextVersion,
          action: 'submitted',
          fromStatus: current.status,
          toStatus: 'pending_review',
          actorUserId: doctorId,
        })

        return fetchPrivateArticle(client, articleId)
      })
    },

    async withdraw(doctorId, articleId, { version }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current || !sameBigintId(current.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (!['pending_review', 'published'].includes(current.status) || Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        let applicableRevision
        if (current.status === 'pending_review') {
          applicableRevision = await fetchLatestSubmittedRevision(client, articleId)
          if (!submittedRevisionMatchesArticle(applicableRevision, current)) {
            throw new ArticleDataError('REVISION_STATE_INVALID')
          }
        } else {
          applicableRevision = await fetchRevisionByNumber(client, articleId, current.published_revision_number)
          if (!revisionContentMatchesArticle(applicableRevision, current)) {
            throw new ArticleDataError('REVISION_STATE_INVALID')
          }
        }

        const toStatus = current.status === 'pending_review' ? 'draft' : 'archived'
        const nextVersion = Number(current.version) + 1

        const updated = current.status === 'pending_review'
          ? await client.query(
            `UPDATE health_articles
             SET status = 'draft',
                 submitted_at = NULL,
                 version = $2,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $3
             RETURNING id`,
            [articleId, nextVersion, version],
          )
          : await client.query(
            `UPDATE health_articles
             SET status = 'archived',
                 archived_by_user_id = $2,
                 archived_at = current_timestamp,
                 version = $3,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $4
             RETURNING id`,
            [articleId, doctorId, nextVersion, version],
          )

        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        await insertModerationEvent(client, {
          articleId,
          revisionId: applicableRevision.id,
          articleVersion: nextVersion,
          action: 'withdrawn',
          fromStatus: current.status,
          toStatus,
          actorUserId: doctorId,
        })

        return fetchPrivateArticle(client, articleId)
      })
    },

    async listForAdmin(adminUserId, { status, editedAfterPublish, limit, offset }) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)

        const values = []
        const conditions = []

        if (status) {
          values.push(status)
          conditions.push(`a.status = $${values.length}`)
        }
        if (editedAfterPublish === true) {
          conditions.push('a.last_edited_after_publish_at IS NOT NULL')
        } else if (editedAfterPublish === false) {
          conditions.push('a.last_edited_after_publish_at IS NULL')
        }

        const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
        const result = await client.query(
          `${privateArticleSelect}
           ${whereSql}
           ORDER BY a.submitted_at ASC NULLS LAST, a.updated_at DESC, a.id ASC
           LIMIT $${values.length + 1}
           OFFSET $${values.length + 2}`,
          [...values, limit + 1, offset],
        )

        return {
          rows: result.rows.slice(0, limit),
          hasMore: result.rows.length > limit,
        }
      })
    },

    async findForAdmin(adminUserId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)
        return fetchPrivateArticle(client, articleId)
      })
    },

    async approve(adminUserId, articleId, { version }) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)

        const target = await client.query(
          `SELECT author_doctor_id FROM health_articles WHERE id = $1`,
          [articleId],
        )
        if (!target.rows[0]) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }

        // Lock author eligibility before locking health_articles to maintain global lock ordering.
        await requireEligibleDoctor(client, target.rows[0].author_doctor_id, {
          unavailableError: 'DOCTOR_UNAVAILABLE',
        })

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current) throw new ArticleDataError('ARTICLE_NOT_FOUND')
        if (current.status !== 'pending_review' || Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        const submittedRevision = await fetchLatestSubmittedRevision(client, articleId)
        if (!submittedRevisionMatchesArticle(submittedRevision, current)) {
          throw new ArticleDataError('REVISION_STATE_INVALID')
        }

        const nextVersion = Number(current.version) + 1
        const updated = await client.query(
          `UPDATE health_articles
           SET status = 'published',
               published_revision_number = $2,
               published_at = COALESCE(published_at, current_timestamp),
               reviewed_by_user_id = $3,
               reviewed_at = current_timestamp,
               version = $4,
               updated_at = current_timestamp
           WHERE id = $1 AND status = 'pending_review' AND version = $5
           RETURNING id`,
          [articleId, submittedRevision.revision_number, adminUserId, nextVersion, version],
        )
        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        await insertModerationEvent(client, {
          articleId,
          revisionId: submittedRevision.id,
          articleVersion: nextVersion,
          action: 'approved',
          fromStatus: 'pending_review',
          toStatus: 'published',
          actorUserId: adminUserId,
        })

        return fetchPrivateArticle(client, articleId)
      })
    },

    async reject(adminUserId, articleId, { version, reason }) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current) throw new ArticleDataError('ARTICLE_NOT_FOUND')
        if (current.status !== 'pending_review' || Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        const submittedRevision = await fetchLatestSubmittedRevision(client, articleId)
        if (!submittedRevisionMatchesArticle(submittedRevision, current)) {
          throw new ArticleDataError('REVISION_STATE_INVALID')
        }

        const nextVersion = Number(current.version) + 1
        const updated = await client.query(
          `UPDATE health_articles
           SET status = 'rejected',
               rejection_reason = $2,
               reviewed_by_user_id = $3,
               reviewed_at = current_timestamp,
               version = $4,
               updated_at = current_timestamp
           WHERE id = $1 AND status = 'pending_review' AND version = $5
           RETURNING id`,
          [articleId, reason, adminUserId, nextVersion, version],
        )
        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        await insertModerationEvent(client, {
          articleId,
          revisionId: submittedRevision.id,
          articleVersion: nextVersion,
          action: 'rejected',
          fromStatus: 'pending_review',
          toStatus: 'rejected',
          reason,
          actorUserId: adminUserId,
        })

        return fetchPrivateArticle(client, articleId)
      })
    },

    async archive(adminUserId, articleId, { version, reason }) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current) throw new ArticleDataError('ARTICLE_NOT_FOUND')
        if (current.status !== 'published' || Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        const publishedRevision = await fetchRevisionByNumber(
          client,
          articleId,
          current.published_revision_number,
        )
        if (!revisionContentMatchesArticle(publishedRevision, current)) {
          throw new ArticleDataError('REVISION_STATE_INVALID')
        }

        const nextVersion = Number(current.version) + 1
        const updated = await client.query(
          `UPDATE health_articles
           SET status = 'archived',
               archive_reason = $2,
               archived_by_user_id = $3,
               archived_at = current_timestamp,
               version = $4,
               updated_at = current_timestamp
           WHERE id = $1 AND status = 'published' AND version = $5
           RETURNING id`,
          [articleId, reason, adminUserId, nextVersion, version],
        )
        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        await insertModerationEvent(client, {
          articleId,
          revisionId: publishedRevision.id,
          articleVersion: nextVersion,
          action: 'archived',
          fromStatus: 'published',
          toStatus: 'archived',
          reason,
          actorUserId: adminUserId,
        })

        return fetchPrivateArticle(client, articleId)
      })
    },

    async listRevisionsForAdmin(adminUserId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)
        const article = await client.query('SELECT id FROM health_articles WHERE id = $1', [articleId])
        if (!article.rows[0]) throw new ArticleDataError('ARTICLE_NOT_FOUND')

        const result = await client.query(
          `SELECT r.*, c.slug AS category_slug, c.name_en AS category_name_en, c.name_hi AS category_name_hi,
                  u.full_name AS created_by_name
           FROM article_revisions r
           JOIN article_categories c ON c.id = r.category_id
           JOIN users u ON u.id = r.created_by_user_id
           WHERE r.article_id = $1
           ORDER BY r.revision_number DESC`,
          [articleId],
        )
        return result.rows
      })
    },

    async listModerationEventsForAdmin(adminUserId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)
        const article = await client.query('SELECT id FROM health_articles WHERE id = $1', [articleId])
        if (!article.rows[0]) throw new ArticleDataError('ARTICLE_NOT_FOUND')

        const result = await client.query(
          `SELECT e.*, u.full_name AS actor_name, u.role AS actor_role, r.revision_number
           FROM article_moderation_events e
           JOIN users u ON u.id = e.actor_user_id
           JOIN article_revisions r ON r.id = e.revision_id
           WHERE e.article_id = $1
           ORDER BY e.created_at DESC, e.id DESC`,
          [articleId],
        )
        return result.rows
      })
    },

    async checkCoverUploadEligibility(doctorId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)
        const result = await client.query(
          `SELECT id, author_doctor_id, status
           FROM health_articles
           WHERE id = $1`,
          [articleId],
        )
        const article = result.rows[0]
        if (!article || !sameBigintId(article.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (!['draft', 'rejected', 'published'].includes(article.status)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }
      })
    },

    async setCoverImage(doctorId, articleId, {
      version,
      coverImageKey,
      coverImageMime,
      coverImageSizeBytes,
      coverImageAlt,
    }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current || !sameBigintId(current.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        if (['draft', 'rejected'].includes(current.status)) {
          const updated = await client.query(
            `UPDATE health_articles
             SET cover_image_key = $2,
                 cover_image_mime = $3,
                 cover_image_size_bytes = $4,
                 cover_image_alt = $5,
                 version = version + 1,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $6
             RETURNING id`,
            [
              articleId,
              coverImageKey,
              coverImageMime,
              coverImageSizeBytes,
              coverImageAlt,
              version,
            ],
          )
          if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')
          return {
            article: await fetchPrivateArticle(client, articleId),
            previousCoverKey: current.cover_image_key ?? null,
          }
        }

        if (current.status === 'published') {
          const currentPublishedRevision = await fetchRevisionByNumber(
            client,
            articleId,
            current.published_revision_number,
          )
          if (!revisionContentMatchesArticle(currentPublishedRevision, current)) {
            throw new ArticleDataError('REVISION_STATE_INVALID')
          }

          const nextVersion = Number(current.version) + 1
          const nextArticleSnapshot = {
            ...current,
            cover_image_key: coverImageKey,
            cover_image_mime: coverImageMime,
            cover_image_size_bytes: coverImageSizeBytes,
            cover_image_alt: coverImageAlt,
          }

          const revision = await insertRevision(client, nextArticleSnapshot, {
            changeType: 'published_edit',
            articleVersion: nextVersion,
            actorUserId: doctorId,
          })

          const updated = await client.query(
            `UPDATE health_articles
             SET cover_image_key = $2,
                 cover_image_mime = $3,
                 cover_image_size_bytes = $4,
                 cover_image_alt = $5,
                 published_revision_number = $6,
                 last_edited_after_publish_at = current_timestamp,
                 version = $7,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $8
             RETURNING id`,
            [
              articleId,
              coverImageKey,
              coverImageMime,
              coverImageSizeBytes,
              coverImageAlt,
              revision.revision_number,
              nextVersion,
              version,
            ],
          )
          if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

          await insertModerationEvent(client, {
            articleId,
            revisionId: revision.id,
            articleVersion: nextVersion,
            action: 'published_edit',
            fromStatus: 'published',
            toStatus: 'published',
            actorUserId: doctorId,
          })

          return {
            article: await fetchPrivateArticle(client, articleId),
            previousCoverKey: current.cover_image_key ?? null,
          }
        }

        throw new ArticleDataError('ARTICLE_CONFLICT')
      })
    },

    async removeCoverImage(doctorId, articleId, { version }) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)

        const locked = await client.query(
          `SELECT * FROM health_articles WHERE id = $1 FOR UPDATE`,
          [articleId],
        )
        const current = locked.rows[0]
        if (!current || !sameBigintId(current.author_doctor_id, doctorId)) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }
        if (Number(current.version) !== Number(version)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }
        if (!['draft', 'rejected', 'published'].includes(current.status)) {
          throw new ArticleDataError('ARTICLE_CONFLICT')
        }

        if (!current.cover_image_key) {
          return {
            article: await fetchPrivateArticle(client, articleId),
            previousCoverKey: null,
            removed: false,
          }
        }

        if (['draft', 'rejected'].includes(current.status)) {
          const updated = await client.query(
            `UPDATE health_articles
             SET cover_image_key = NULL,
                 cover_image_mime = NULL,
                 cover_image_size_bytes = NULL,
                 cover_image_alt = NULL,
                 version = version + 1,
                 updated_at = current_timestamp
             WHERE id = $1 AND version = $2
             RETURNING id`,
            [articleId, version],
          )
          if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')
          return {
            article: await fetchPrivateArticle(client, articleId),
            previousCoverKey: current.cover_image_key,
            removed: true,
          }
        }

        const currentPublishedRevision = await fetchRevisionByNumber(
          client,
          articleId,
          current.published_revision_number,
        )
        if (!revisionContentMatchesArticle(currentPublishedRevision, current)) {
          throw new ArticleDataError('REVISION_STATE_INVALID')
        }

        const nextVersion = Number(current.version) + 1
        const nextArticleSnapshot = {
          ...current,
          cover_image_key: null,
          cover_image_mime: null,
          cover_image_size_bytes: null,
          cover_image_alt: null,
        }

        const revision = await insertRevision(client, nextArticleSnapshot, {
          changeType: 'published_edit',
          articleVersion: nextVersion,
          actorUserId: doctorId,
        })

        const updated = await client.query(
          `UPDATE health_articles
           SET cover_image_key = NULL,
               cover_image_mime = NULL,
               cover_image_size_bytes = NULL,
               cover_image_alt = NULL,
               published_revision_number = $2,
               last_edited_after_publish_at = current_timestamp,
               version = $3,
               updated_at = current_timestamp
           WHERE id = $1 AND version = $4
           RETURNING id`,
          [articleId, revision.revision_number, nextVersion, version],
        )
        if (!updated.rows[0]) throw new ArticleDataError('ARTICLE_CONFLICT')

        await insertModerationEvent(client, {
          articleId,
          revisionId: revision.id,
          articleVersion: nextVersion,
          action: 'published_edit',
          fromStatus: 'published',
          toStatus: 'published',
          actorUserId: doctorId,
        })

        return {
          article: await fetchPrivateArticle(client, articleId),
          previousCoverKey: current.cover_image_key,
          removed: true,
        }
      })
    },

    async isCoverKeyReferenced(coverKey) {
      if (!coverKey) return false
      const result = await databaseProvider().query(
        `SELECT (
           EXISTS (SELECT 1 FROM health_articles WHERE cover_image_key = $1)
           OR EXISTS (SELECT 1 FROM article_revisions WHERE cover_image_key = $1)
         ) AS is_referenced`,
        [coverKey],
      )
      return Boolean(result.rows[0]?.is_referenced)
    },

    async findCoverForDoctor(doctorId, articleId) {
      return withTransaction(databaseProvider, async client => {
        await requireEligibleDoctor(client, doctorId)
        const result = await client.query(
          `SELECT id, cover_image_key, cover_image_mime, cover_image_size_bytes
           FROM health_articles
           WHERE id = $1 AND author_doctor_id = $2`,
          [articleId, doctorId],
        )
        return result.rows[0] ?? null
      })
    },

    async findCoverForAdmin(adminUserId, articleId, { revisionNumber } = {}) {
      return withTransaction(databaseProvider, async client => {
        await requireEnabledAdmin(client, adminUserId)
        const articleResult = await client.query(
          `SELECT id, cover_image_key, cover_image_mime, cover_image_size_bytes
           FROM health_articles
           WHERE id = $1`,
          [articleId],
        )
        const article = articleResult.rows[0]
        if (!article) {
          throw new ArticleDataError('ARTICLE_NOT_FOUND')
        }

        if (revisionNumber !== undefined) {
          const revisionResult = await client.query(
            `SELECT id, cover_image_key, cover_image_mime, cover_image_size_bytes
             FROM article_revisions
             WHERE article_id = $1 AND revision_number = $2`,
            [articleId, revisionNumber],
          )
          const revision = revisionResult.rows[0]
          if (!revision) {
            throw new ArticleDataError('REVISION_NOT_FOUND')
          }
          return revision
        }

        return article
      })
    },

    async findPublicCoverById(articleId) {
      const result = await databaseProvider().query(
        `SELECT
           ar.cover_image_key,
           ar.cover_image_mime,
           ar.cover_image_size_bytes
         FROM health_articles a
         JOIN article_revisions ar
           ON ar.article_id = a.id
          AND ar.revision_number = a.published_revision_number
         JOIN users u ON u.id = a.author_doctor_id
         JOIN doctor_profiles dp ON dp.user_id = u.id
         JOIN doctor_verifications dv ON dv.doctor_id = u.id
         WHERE a.id = $1
           AND a.status = 'published'
           AND ${publicAuthorRule}`,
        [articleId],
      )
      return result.rows[0] ?? null
    },
  }
}

export const articleRepository = createArticleRepository()
