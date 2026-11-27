import { getPool } from '../db/pool.js'

export class DocumentDataError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export const documentLimits = Object.freeze({
  maxFileBytes: 2 * 1024 * 1024,
  maxFilesPerPatient: 10,
  maxBytesPerPatient: 20 * 1024 * 1024,
  maxGlobalBytes: 100 * 1024 * 1024,
})

async function withTransaction(databaseProvider, callback) {
  const client = await databaseProvider().connect()
  try {
    await client.query('BEGIN')
    const result = await callback(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

async function insertAuditLog(client, { actorUserId, actorRole, action, documentId, appointmentId = null }) {
  await client.query(
    `INSERT INTO document_audit_logs (actor_user_id, actor_role, action, document_id, appointment_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [actorUserId, actorRole, action, documentId, appointmentId],
  )
}

export function createDocumentRepository(databaseProvider = getPool) {
  return {
    async createForPatient({ patientId, filename, mimeType, byteSize, content, limits = documentLimits }) {
      return withTransaction(databaseProvider, async client => {
        await client.query('SELECT pg_advisory_xact_lock(17905, 1)')

        const profileResult = await client.query(
          'SELECT user_id FROM patient_profiles WHERE user_id = $1 FOR UPDATE',
          [patientId],
        )
        if (profileResult.rowCount === 0) {
          throw new DocumentDataError('PATIENT_PROFILE_NOT_FOUND')
        }

        const patientQuotaResult = await client.query(
          `SELECT COUNT(*)::int AS doc_count, COALESCE(SUM(byte_size), 0)::bigint AS total_bytes
           FROM patient_documents
           WHERE patient_id = $1`,
          [patientId],
        )
        const { doc_count: docCount, total_bytes: patientBytes } = patientQuotaResult.rows[0]
        if (docCount >= limits.maxFilesPerPatient) {
          throw new DocumentDataError('DOCUMENT_COUNT_LIMIT_EXCEEDED')
        }
        if (Number(patientBytes) + byteSize > limits.maxBytesPerPatient) {
          throw new DocumentDataError('PATIENT_QUOTA_EXCEEDED')
        }

        const globalQuotaResult = await client.query(
          'SELECT COALESCE(SUM(byte_size), 0)::bigint AS total_bytes FROM patient_documents',
        )
        if (Number(globalQuotaResult.rows[0].total_bytes) + byteSize > limits.maxGlobalBytes) {
          throw new DocumentDataError('GLOBAL_QUOTA_EXCEEDED')
        }

        const insertResult = await client.query(
          `INSERT INTO patient_documents (patient_id, filename, mime_type, byte_size, content)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id, filename, mime_type, byte_size, created_at`,
          [patientId, filename, mimeType, byteSize, content],
        )
        const document = insertResult.rows[0]

        await insertAuditLog(client, {
          actorUserId: patientId,
          actorRole: 'patient',
          action: 'upload',
          documentId: document.id,
        })

        return document
      })
    },

    async listForPatient(patientId) {
      const result = await databaseProvider().query(
        `SELECT id, filename, mime_type, byte_size, created_at
         FROM patient_documents
         WHERE patient_id = $1
         ORDER BY created_at DESC, id DESC`,
        [patientId],
      )
      return result.rows
    },

    async downloadForPatient({ patientId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const result = await client.query(
          `SELECT id, filename, mime_type, byte_size, content, created_at
           FROM patient_documents
           WHERE id = $1 AND patient_id = $2`,
          [documentId, patientId],
        )
        if (result.rowCount === 0) {
          return null
        }

        await insertAuditLog(client, {
          actorUserId: patientId,
          actorRole: 'patient',
          action: 'download',
          documentId,
        })

        return result.rows[0]
      })
    },

    async deleteForPatient({ patientId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const result = await client.query(
          `DELETE FROM patient_documents
           WHERE id = $1 AND patient_id = $2
           RETURNING id`,
          [documentId, patientId],
        )
        if (result.rowCount === 0) {
          return false
        }

        await insertAuditLog(client, {
          actorUserId: patientId,
          actorRole: 'patient',
          action: 'delete',
          documentId,
        })

        return true
      })
    },
  }
}

export const documentRepository = createDocumentRepository()
