import { createHash } from 'node:crypto'
import { parseBigintId } from '../lib/marketplace-ids.js'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { resolveArticleCoverStorageFromEnv } from '../storage/article-cover.storage.js'
import { validateAndNormalizeCoverImage } from '../validation/article-cover-image.js'
import { buildDemoCoverSvg, healthHubDemoArticles } from './health-hub-demo-data.js'

const DEMO_COVERS_DIR = fileURLToPath(new URL('./assets/demo-covers', import.meta.url))

export const EXPECTED_DEV_DATABASE = 'medreach_dev'
export const EXPECTED_DEV_PORT = '5432'
export const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost'])
export const ALLOWED_POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:'])
export const DEMO_DOCTOR_EMAIL = 'demo.healthhub.doctor@medreach.example.test'
export const DEMO_ADMIN_EMAIL = 'demo.healthhub.admin@medreach.example.test'
export const DEMO_DOCTOR_FULL_NAME = 'MedReach Demo Health Educator (Synthetic)'
export const DEMO_ADMIN_FULL_NAME = 'MedReach Demo Content Moderator (Synthetic)'
export const DEMO_DOCTOR_QUALIFICATION = 'Synthetic Demo Author Account'
export const DEMO_DOCTOR_REGISTRATION = 'DEMO-SYNTHETIC-001'
export const NON_LOGIN_SEED_HASH = '$argon2id$v=19$m=65536,t=3,p=1$ZGV2ZWxvcG1lbnQtc2VlZA$bm90LXVzZWQtZm9yLWxvZ2lu'
const SEED_ADVISORY_LOCK_KEY = 72910421

export function assertLocalDevDatabaseConfig(envInput = process.env) {
  if (envInput.NODE_ENV !== 'development') {
    throw new Error('Development demo article seed requires NODE_ENV=development.')
  }

  if (envInput.DATABASE_SSL !== 'false') {
    throw new Error('Development demo article seed requires DATABASE_SSL=false.')
  }

  const rawDatabaseUrl = envInput.DATABASE_URL
  if (typeof rawDatabaseUrl !== 'string' || rawDatabaseUrl.trim() === '') {
    throw new Error('DATABASE_URL must be configured for local development seeding.')
  }

  let parsedUrl
  try {
    parsedUrl = new URL(rawDatabaseUrl)
  } catch {
    throw new Error('Invalid DATABASE_URL format for local development seeding.')
  }

  if (envInput.HEALTH_HUB_DEMO_TARGET === 'local-development') {
    if (parsedUrl.protocol !== 'postgresql:' && parsedUrl.protocol !== 'postgres:') throw new Error('Invalid local seed protocol')
    if (parsedUrl.hostname !== '127.0.0.1' || parsedUrl.port !== '55459' || parsedUrl.pathname !== '/postgres'
      || decodeURIComponent(parsedUrl.username) !== 'medreach_dev' || parsedUrl.search || parsedUrl.hash) {
      throw new Error('Explicit local development seed requires the existing loopback port 55459 postgres database and medreach_dev role')
    }
    return
  }

  if (
    !ALLOWED_POSTGRES_PROTOCOLS.has(parsedUrl.protocol)
    || !ALLOWED_LOCAL_HOSTS.has(parsedUrl.hostname)
    || parsedUrl.port !== EXPECTED_DEV_PORT
    || parsedUrl.pathname !== `/${EXPECTED_DEV_DATABASE}`
    || parsedUrl.search !== ''
    || parsedUrl.hash !== ''
  ) {
    throw new Error(
      `Refusing to seed: DATABASE_URL must target local ${EXPECTED_DEV_DATABASE} on port ${EXPECTED_DEV_PORT} without query parameters or fragments.`,
    )
  }
}

export async function assertLiveLocalDevDatabase(pool, envInput = process.env) {
  if (envInput.HEALTH_HUB_DEMO_TARGET === 'local-development') {
    const actual = (await pool.query('SELECT current_database() AS db_name,current_user AS role,inet_server_addr()::text AS address,inet_server_port() AS port')).rows[0]
    if (actual?.db_name !== 'postgres' || actual.role !== 'medreach_dev' || actual.port !== 55459 || !actual.address?.startsWith('127.')) throw new Error('Connected local development seed target mismatch')
    return
  }
  let dbCheck
  try {
    dbCheck = await pool.query('SELECT current_database() AS db_name')
  } catch {
    throw new Error(`Unable to verify target database ${EXPECTED_DEV_DATABASE}.`)
  }

  if (dbCheck.rows[0]?.db_name !== EXPECTED_DEV_DATABASE) {
    throw new Error(
      `Refusing to seed: connected database is ${dbCheck.rows[0]?.db_name ?? 'unknown'}, expected ${EXPECTED_DEV_DATABASE}.`,
    )
  }
}

export async function ensureSyntheticAccounts(pool) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    const adminResult = await client.query(
      `SELECT id, full_name, password_hash, role, is_enabled
       FROM users
       WHERE email = $1
       FOR UPDATE`,
      [DEMO_ADMIN_EMAIL],
    )

    let adminId
    if (adminResult.rowCount > 0) {
      const admin = adminResult.rows[0]
      if (
        admin.role !== 'admin'
        || admin.full_name !== DEMO_ADMIN_FULL_NAME
        || admin.password_hash !== NON_LOGIN_SEED_HASH
        || admin.is_enabled !== true
      ) {
        throw new Error('Unexpected account occupies reserved synthetic admin email.')
      }
      adminId = parseBigintId(admin.id)
    } else {
      const insertedAdmin = await client.query(
        `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, 'admin', true)
         RETURNING id`,
        [DEMO_ADMIN_FULL_NAME, DEMO_ADMIN_EMAIL, NON_LOGIN_SEED_HASH],
      )
      adminId = parseBigintId(insertedAdmin.rows[0].id)
    }

    const doctorResult = await client.query(
      `SELECT
         u.id,
         u.full_name,
         u.password_hash,
         u.role,
         u.is_enabled,
         dp.qualification,
         dv.status AS verification_status,
         dv.registration_number
       FROM users u
       LEFT JOIN doctor_profiles dp ON dp.user_id = u.id
       LEFT JOIN doctor_verifications dv ON dv.doctor_id = u.id
       WHERE u.email = $1
       FOR UPDATE OF u`,
      [DEMO_DOCTOR_EMAIL],
    )

    let doctorId
    if (doctorResult.rowCount > 0) {
      const doctor = doctorResult.rows[0]
      if (
        doctor.role !== 'doctor'
        || doctor.full_name !== DEMO_DOCTOR_FULL_NAME
        || doctor.password_hash !== NON_LOGIN_SEED_HASH
        || doctor.is_enabled !== true
        || doctor.qualification !== DEMO_DOCTOR_QUALIFICATION
        || doctor.verification_status !== 'approved'
        || doctor.registration_number !== DEMO_DOCTOR_REGISTRATION
      ) {
        throw new Error('Unexpected account occupies reserved synthetic doctor email.')
      }
      doctorId = parseBigintId(doctor.id)
    } else {
      const insertedDoctor = await client.query(
        `INSERT INTO users (full_name, email, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, 'doctor', true)
         RETURNING id`,
        [DEMO_DOCTOR_FULL_NAME, DEMO_DOCTOR_EMAIL, NON_LOGIN_SEED_HASH],
      )
      doctorId = parseBigintId(insertedDoctor.rows[0].id)

      await client.query(
        `INSERT INTO doctor_profiles (
           user_id, qualification, experience_years, bio, clinic_name,
           clinic_city, clinic_district, default_fee
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          doctorId,
          DEMO_DOCTOR_QUALIFICATION,
          1,
          'Synthetic demonstration author account used solely to populate sample Health Hub articles in local development.',
          'MedReach Local Demo Hub',
          'Bengaluru',
          'Bengaluru Urban',
          0,
        ],
      )

      await client.query(
        `INSERT INTO doctor_verifications (
           doctor_id, registration_number, issuing_authority, status,
           reviewed_by_user_id, reviewed_at
         )
         VALUES ($1, $2, $3, 'approved', $4, current_timestamp)`,
        [
          doctorId,
          DEMO_DOCTOR_REGISTRATION,
          'MedReach Local Demo Seed (Not Real Registration)',
          adminId,
        ],
      )
    }

    await client.query('COMMIT')
    return { doctorId, adminId }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

function matchesDemoArticleContent(row, item, categoryId) {
  const actualAlt = row.cover_image_alt ?? null
  const altMatches = row.cover_image_key
    ? (actualAlt === item.coverImageAlt || (item.legacyCoverImageAlt && actualAlt === item.legacyCoverImageAlt))
    : actualAlt === null
  return (
    Number(row.category_id) === Number(categoryId)
    && row.summary === item.summary
    && row.body_markdown === item.bodyMarkdown
    && altMatches
  )
}

export async function loadDemoCoverBuffer(item) {
  if (item?.coverImageFile) {
    const safeName = path.basename(item.coverImageFile)
    if (safeName !== item.coverImageFile || !safeName.endsWith('.webp')) {
      throw new Error(`Invalid demo cover filename: ${item.coverImageFile}`)
    }
    return fs.readFile(path.join(DEMO_COVERS_DIR, safeName))
  }
  const svg = buildDemoCoverSvg(item.coverPalette ?? item)
  return sharp(Buffer.from(svg, 'utf8')).png({ compressionLevel: 9 }).toBuffer()
}

export async function seedHealthHubDemo({
  pool,
  articleService,
  envInput = process.env,
  articles = healthHubDemoArticles,
  coverGenerator = loadDemoCoverBuffer,
  assertTargetDatabase = async () => {
    assertLocalDevDatabaseConfig(envInput)
    await assertLiveLocalDevDatabase(pool, envInput)
  },
} = {}) {
  await assertTargetDatabase()

  const lockClient = await pool.connect()
  let lockAcquired = false
  let destroyLockConnection = false

  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [SEED_ADVISORY_LOCK_KEY])
    lockAcquired = true

    const { doctorId, adminId } = await ensureSyntheticAccounts(pool)

    const categoryRows = await pool.query('SELECT id, slug FROM article_categories')
    const categoryIdBySlug = new Map(categoryRows.rows.map(row => [row.slug, Number(row.id)]))

    const existingResult = await pool.query(
      `SELECT
         a.id,
         a.category_id,
         a.language,
         a.title,
         a.summary,
         a.body_markdown,
         a.cover_image_key,
         a.cover_image_alt,
         a.status,
         a.version,
         EXISTS (
           SELECT 1
           FROM article_moderation_events ame
           WHERE ame.article_id = a.id
             AND ame.action = 'withdrawn'
         ) AS has_been_withdrawn
       FROM health_articles a
       WHERE a.author_doctor_id = $1
       ORDER BY a.id ASC`,
      [doctorId],
    )

    const expectedKeys = new Set(articles.map(item => `${item.language}::${item.title}`))
    const existingByKey = new Map()
    const preservedUnmatched = []

    for (const row of existingResult.rows) {
      const key = `${row.language}::${row.title}`
      if (!expectedKeys.has(key)) {
        preservedUnmatched.push({
          id: Number(row.id),
          title: row.title,
          language: row.language,
          status: row.status,
        })
        continue
      }
      if (!existingByKey.has(key)) existingByKey.set(key, [])
      existingByKey.get(key).push(row)
    }

    const created = []
    const recovered = []
    const skipped = []
    const preservedModified = []
    const preservedTerminal = []
    const preservedWithdrawn = []
    const unexpected = []

    for (const item of articles) {
      const categoryId = categoryIdBySlug.get(item.categorySlug)
      if (!categoryId) {
        throw new Error(`Missing category slug in database: ${item.categorySlug}`)
      }

      const key = `${item.language}::${item.title}`
      const matches = existingByKey.get(key) ?? []

      if (matches.length > 1) {
        unexpected.push({
          title: item.title,
          language: item.language,
          reason: 'duplicate_rows_detected',
          count: matches.length,
        })
        continue
      }

      if (matches.length === 0) {
        if (preservedUnmatched.length > 0) {
          unexpected.push({
            title: item.title,
            language: item.language,
            reason: 'unmatched_existing_records_present',
          })
          continue
        }

        const { article: draft } = await articleService.createDraft(doctorId, {
          categoryId,
          language: item.language,
          title: item.title,
          summary: item.summary,
          bodyMarkdown: item.bodyMarkdown,
        })

        let current = draft
        const coverBuffer = await coverGenerator(item.coverImageFile ? item : item.coverPalette)
        const { article: withCover } = await articleService.uploadCover(doctorId, current.id, {
          file: { buffer: coverBuffer },
          version: current.version,
          coverImageAlt: item.coverImageAlt,
        })
        current = withCover

        const { article: submitted } = await articleService.submit(doctorId, current.id, {
          version: current.version,
        })
        current = submitted

        const { article: published } = await articleService.approve(adminId, current.id, {
          version: current.version,
        })

        created.push({
          id: published.id,
          title: published.title,
          category: published.category?.nameEn ?? item.categorySlug,
          language: published.language,
          status: published.status,
          hasCoverImage: published.hasCoverImage,
        })
        continue
      }

      const existing = matches[0]
      if (!matchesDemoArticleContent(existing, item, categoryId)) {
        preservedModified.push({
          id: Number(existing.id),
          title: existing.title,
          language: existing.language,
          status: existing.status,
        })
        continue
      }

      if (existing.status === 'published') {
        skipped.push(item.title)
        continue
      }

      if (existing.status === 'rejected' || existing.status === 'archived') {
        preservedTerminal.push({
          id: Number(existing.id),
          title: existing.title,
          language: existing.language,
          status: existing.status,
        })
        continue
      }

      if (existing.status === 'draft') {
        if (existing.has_been_withdrawn) {
          preservedWithdrawn.push({
            id: Number(existing.id),
            title: existing.title,
            language: existing.language,
            status: existing.status,
          })
          continue
        }

        const maxInitialSeedDraftVersion = existing.cover_image_key ? 2 : 1
        if (Number(existing.version) > maxInitialSeedDraftVersion) {
          preservedModified.push({
            id: Number(existing.id),
            title: existing.title,
            language: existing.language,
            status: existing.status,
          })
          continue
        }

        let currentVersion = Number(existing.version)
        const articleId = Number(existing.id)

        if (!existing.cover_image_key) {
          const coverBuffer = await coverGenerator(item.coverImageFile ? item : item.coverPalette)
          const { article: withCover } = await articleService.uploadCover(doctorId, articleId, {
            file: { buffer: coverBuffer },
            version: currentVersion,
            coverImageAlt: item.coverImageAlt,
          })
          currentVersion = Number(withCover.version)
        }

        const { article: submitted } = await articleService.submit(doctorId, articleId, {
          version: currentVersion,
        })
        currentVersion = Number(submitted.version)

        const { article: published } = await articleService.approve(adminId, articleId, {
          version: currentVersion,
        })

        recovered.push({
          id: published.id,
          title: published.title,
          fromStatus: 'draft',
          status: published.status,
          hasCoverImage: published.hasCoverImage,
        })
        continue
      }

      if (existing.status === 'pending_review') {
        const { article: published } = await articleService.approve(adminId, Number(existing.id), {
          version: Number(existing.version),
        })

        recovered.push({
          id: published.id,
          title: published.title,
          fromStatus: 'pending_review',
          status: published.status,
          hasCoverImage: published.hasCoverImage,
        })
        continue
      }

      unexpected.push({
        id: Number(existing.id),
        title: existing.title,
        language: existing.language,
        status: existing.status,
        reason: 'unexpected_status',
      })
    }

    return {
      database: envInput.HEALTH_HUB_DEMO_TARGET === 'local-development' ? 'postgres' : EXPECTED_DEV_DATABASE,
      createdCount: created.length,
      recoveredCount: recovered.length,
      skippedCount: skipped.length,
      preservedModifiedCount: preservedModified.length,
      preservedTerminalCount: preservedTerminal.length,
      preservedWithdrawnCount: preservedWithdrawn.length,
      preservedUnmatchedCount: preservedUnmatched.length,
      unexpectedCount: unexpected.length,
      created,
      recovered,
      skipped,
      preservedModified,
      preservedTerminal,
      preservedWithdrawn,
      preservedUnmatched,
      unexpected,
    }
  } finally {
    if (lockAcquired) {
      try {
        const unlockResult = await lockClient.query(
          'SELECT pg_advisory_unlock($1) AS released',
          [SEED_ADVISORY_LOCK_KEY],
        )
        if (unlockResult.rows[0]?.released !== true) {
          destroyLockConnection = true
        }
      } catch {
        destroyLockConnection = true
      }
    }
    lockClient.release(destroyLockConnection)
  }
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export async function refreshHealthHubDemoCovers({
  pool,
  articleService,
  coverStorage = resolveArticleCoverStorageFromEnv(),
  envInput = process.env,
  articles = healthHubDemoArticles,
  coverLoader = loadDemoCoverBuffer,
  assertTargetDatabase = async () => {
    assertLocalDevDatabaseConfig(envInput)
    await assertLiveLocalDevDatabase(pool, envInput)
  },
} = {}) {
  await assertTargetDatabase()

  const lockClient = await pool.connect()
  let lockAcquired = false
  let destroyLockConnection = false

  try {
    await lockClient.query('SELECT pg_advisory_lock($1)', [SEED_ADVISORY_LOCK_KEY])
    lockAcquired = true

    const { doctorId } = await ensureSyntheticAccounts(pool)

    const categoryRows = await pool.query('SELECT id, slug FROM article_categories')
    const categoryIdBySlug = new Map(categoryRows.rows.map(row => [row.slug, Number(row.id)]))

    const existingResult = await pool.query(
      `SELECT
         a.id,
         a.category_id,
         a.language,
         a.title,
         a.summary,
         a.body_markdown,
         a.cover_image_key,
         a.cover_image_mime,
         a.cover_image_size_bytes,
         a.cover_image_alt,
         a.status,
         a.version
       FROM health_articles a
       WHERE a.author_doctor_id = $1
       ORDER BY a.id ASC`,
      [doctorId],
    )

    const existingByKey = new Map()
    for (const row of existingResult.rows) {
      const key = `${row.language}::${row.title}`
      if (!existingByKey.has(key)) existingByKey.set(key, [])
      existingByKey.get(key).push(row)
    }

    const refreshed = []
    const skipped = []
    const preserved = []
    const missing = []

    for (const item of articles) {
      const categoryId = categoryIdBySlug.get(item.categorySlug)
      if (!categoryId) {
        throw new Error(`Missing category slug in database: ${item.categorySlug}`)
      }

      const key = `${item.language}::${item.title}`
      const matches = existingByKey.get(key) ?? []

      if (matches.length === 0) {
        missing.push(item.title)
        continue
      }
      if (matches.length > 1) {
        preserved.push({ title: item.title, reason: 'duplicate_rows_detected' })
        continue
      }

      const existing = matches[0]
      if (existing.status !== 'published') {
        preserved.push({ id: Number(existing.id), title: existing.title, status: existing.status, reason: 'not_published' })
        continue
      }

      if (!matchesDemoArticleContent(existing, item, categoryId)) {
        preserved.push({ id: Number(existing.id), title: existing.title, status: existing.status, reason: 'modified_content' })
        continue
      }

      const coverBuffer = await coverLoader(item)
      const normalizedCover = await validateAndNormalizeCoverImage(coverBuffer)

      let alreadyRefreshed = false
      if (
        existing.cover_image_key
        && existing.cover_image_mime === 'image/webp'
        && existing.cover_image_alt === item.coverImageAlt
        && coverStorage?.isConfigured
      ) {
        try {
          const storedObject = await coverStorage.getObject({ key: existing.cover_image_key })
          if (storedObject?.buffer && sha256Hex(storedObject.buffer) === sha256Hex(normalizedCover.buffer)) {
            alreadyRefreshed = true
          }
        } catch {
          alreadyRefreshed = false
        }
      }

      if (alreadyRefreshed) {
        skipped.push(item.title)
        continue
      }

      const { article: updated } = await articleService.uploadCover(doctorId, Number(existing.id), {
        file: { buffer: coverBuffer },
        version: Number(existing.version),
        coverImageAlt: item.coverImageAlt,
      })

      refreshed.push({
        id: updated.id,
        title: updated.title,
        version: updated.version,
        coverImageMime: updated.coverImageMime,
        coverImageSizeBytes: updated.coverImageSizeBytes,
      })
    }

    return {
      database: envInput.HEALTH_HUB_DEMO_TARGET === 'local-development' ? 'postgres' : EXPECTED_DEV_DATABASE,
      refreshedCount: refreshed.length,
      skippedCount: skipped.length,
      preservedCount: preserved.length,
      missingCount: missing.length,
      refreshed,
      skipped,
      preserved,
      missing,
    }
  } finally {
    if (lockAcquired) {
      try {
        const unlockResult = await lockClient.query(
          'SELECT pg_advisory_unlock($1) AS released',
          [SEED_ADVISORY_LOCK_KEY],
        )
        if (unlockResult.rows[0]?.released !== true) {
          destroyLockConnection = true
        }
      } catch {
        destroyLockConnection = true
      }
    }
    lockClient.release(destroyLockConnection)
  }
}
