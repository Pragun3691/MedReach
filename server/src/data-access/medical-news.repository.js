import { getPool } from '../db/pool.js'

export const DEFAULT_MAX_ITEMS_PER_SOURCE = 500
export const DEFAULT_MAX_AGE_DAYS = 180
const NEWS_REFRESH_ADVISORY_LOCK_KEY = 72910555

export function createMedicalNewsRepository(databaseProvider = getPool) {
  return {
    async withRefreshLock(work) {
      const client = await databaseProvider().connect()
      let lockAcquired = false
      let destroyConnection = false

      try {
        const lockRes = await client.query(
          'SELECT pg_try_advisory_lock($1) AS acquired',
          [NEWS_REFRESH_ADVISORY_LOCK_KEY],
        )
        lockAcquired = lockRes.rows[0]?.acquired === true
        if (!lockAcquired) {
          return { acquired: false, result: null }
        }

        const result = await work()
        return { acquired: true, result }
      } finally {
        if (lockAcquired) {
          try {
            const unlockRes = await client.query(
              'SELECT pg_advisory_unlock($1) AS released',
              [NEWS_REFRESH_ADVISORY_LOCK_KEY],
            )
            if (unlockRes.rows[0]?.released !== true) {
              destroyConnection = true
            }
          } catch {
            destroyConnection = true
          }
        }
        client.release(destroyConnection)
      }
    },

    async listActiveSources() {
      const result = await databaseProvider().query(
        `SELECT
           id,
           source_key,
           name,
           attribution_label,
           default_category,
           language,
           is_active,
           etag,
           last_modified_header,
           last_fetched_at,
           last_success_at,
           consecutive_failures,
           last_error_code
         FROM medical_news_sources
         WHERE is_active = TRUE
         ORDER BY id ASC`,
      )
      return result.rows
    },

    async persistSourceRefreshSuccess({
      sourceId,
      items,
      etag = null,
      lastModifiedHeader = null,
      maxItemsPerSource = DEFAULT_MAX_ITEMS_PER_SOURCE,
      maxAgeDays = DEFAULT_MAX_AGE_DAYS,
    }) {
      const client = await databaseProvider().connect()
      try {
        await client.query('BEGIN')

        const lockedSource = await client.query(
          `SELECT id
           FROM medical_news_sources
           WHERE id = $1
           FOR UPDATE`,
          [sourceId],
        )
        if (lockedSource.rowCount === 0) {
          throw new Error(`Unknown medical news source id: ${sourceId}`)
        }

        let upsertedCount = 0
        let crossSourceSkippedCount = 0

        for (const item of items) {
          // Deterministic cross-source collision handling: preserve first-ingested
          // source attribution and never overwrite another source's item.
          const collision = await client.query(
            `SELECT source_id
             FROM medical_news_items
             WHERE canonical_url = $1`,
            [item.canonicalUrl],
          )
          if (collision.rowCount > 0 && Number(collision.rows[0].source_id) !== Number(sourceId)) {
            crossSourceSkippedCount += 1
            continue
          }

          await client.query(
            `INSERT INTO medical_news_items (
               source_id, external_guid, canonical_url, title, summary,
               category, language, published_at, fetched_at
             )
             VALUES ($1, $2, $3, $4, '', $5, $6, $7, current_timestamp)
             ON CONFLICT (source_id, external_guid) DO UPDATE
               SET canonical_url = EXCLUDED.canonical_url,
                   title = EXCLUDED.title,
                   summary = '',
                   category = EXCLUDED.category,
                   language = EXCLUDED.language,
                   published_at = EXCLUDED.published_at,
                   fetched_at = current_timestamp,
                   updated_at = current_timestamp`,
            [
              sourceId,
              item.externalGuid,
              item.canonicalUrl,
              item.title,
              item.category,
              item.language,
              item.publishedAt,
            ],
          )
          upsertedCount += 1
        }

        const pruneResult = await client.query(
          `DELETE FROM medical_news_items
           WHERE source_id = $1
             AND (
               published_at < current_timestamp - ($2 * interval '1 day')
               OR id NOT IN (
                 SELECT id
                 FROM medical_news_items
                 WHERE source_id = $1
                 ORDER BY published_at DESC, id DESC
                 LIMIT $3
               )
             )`,
          [sourceId, maxAgeDays, maxItemsPerSource],
        )

        await client.query(
          `UPDATE medical_news_sources
           SET etag = $2,
               last_modified_header = $3,
               last_fetched_at = current_timestamp,
               last_success_at = current_timestamp,
               consecutive_failures = 0,
               last_error_code = NULL,
               updated_at = current_timestamp
           WHERE id = $1`,
          [sourceId, etag, lastModifiedHeader],
        )

        await client.query('COMMIT')
        return {
          upsertedCount,
          crossSourceSkippedCount,
          prunedCount: pruneResult.rowCount ?? 0,
        }
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      } finally {
        client.release()
      }
    },

    async recordSourceNotModified({ sourceId, etag = null, lastModifiedHeader = null }) {
      await databaseProvider().query(
        `UPDATE medical_news_sources
         SET etag = COALESCE($2, etag),
             last_modified_header = COALESCE($3, last_modified_header),
             last_fetched_at = current_timestamp,
             last_success_at = current_timestamp,
             consecutive_failures = 0,
             last_error_code = NULL,
             updated_at = current_timestamp
         WHERE id = $1`,
        [sourceId, etag, lastModifiedHeader],
      )
    },

    async recordSourceFailure({ sourceId, errorCode }) {
      const normalizedCode = String(errorCode || 'INGEST_FAILED').slice(0, 80)
      await databaseProvider().query(
        `UPDATE medical_news_sources
         SET last_fetched_at = current_timestamp,
             consecutive_failures = consecutive_failures + 1,
             last_error_code = $2,
             updated_at = current_timestamp
         WHERE id = $1`,
        [sourceId, normalizedCode],
      )
    },

    async listPublicNews({ q, source, category, limit, offset }) {
      const database = databaseProvider()
      const values = []
      const conditions = ['s.is_active = TRUE']

      if (q) {
        const escapedQ = q.replace(/[\\%_]/g, '\\$&')
        values.push(`%${escapedQ}%`)
        conditions.push(`i.title ILIKE $${values.length} ESCAPE '\\'`)
      }

      if (source) {
        values.push(source)
        conditions.push(`s.source_key = $${values.length}`)
      }

      if (category) {
        values.push(category)
        conditions.push(`i.category = $${values.length}`)
      }

      const whereSql = `WHERE ${conditions.join(' AND ')}`

      const countResult = await database.query(
        `SELECT COUNT(*)::int AS total
         FROM medical_news_items i
         JOIN medical_news_sources s ON s.id = i.source_id
         ${whereSql}`,
        values,
      )

      const limitPlaceholder = `$${values.length + 1}`
      const offsetPlaceholder = `$${values.length + 2}`
      const itemsResult = await database.query(
        `SELECT
           i.id,
           i.title,
           i.summary,
           i.canonical_url,
           i.category,
           i.language,
           i.published_at,
           s.source_key,
           s.name AS source_name,
           s.attribution_label AS source_attribution_label,
           s.homepage_url AS source_homepage_url
         FROM medical_news_items i
         JOIN medical_news_sources s ON s.id = i.source_id
         ${whereSql}
         ORDER BY i.published_at DESC, i.id DESC
         LIMIT ${limitPlaceholder}
         OFFSET ${offsetPlaceholder}`,
        [...values, limit, offset],
      )

      const sourcesResult = await database.query(
        `SELECT
           source_key,
           name,
           attribution_label,
           homepage_url,
           last_success_at
         FROM medical_news_sources
         WHERE is_active = TRUE
         ORDER BY id ASC`,
      )

      return {
        rows: itemsResult.rows,
        total: Number(countResult.rows[0].total),
        sources: sourcesResult.rows,
      }
    },
  }
}

export const medicalNewsRepository = createMedicalNewsRepository()
