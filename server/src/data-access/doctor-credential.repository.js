import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'

export const doctorCredentialLimits = Object.freeze({
  maxFileBytes: 2 * 1024 * 1024,
  maxFilesPerDoctor: 10,
  maxBytesPerDoctor: 20 * 1024 * 1024,
})

async function withTransaction(databaseProvider, work) {
  const client = await databaseProvider().connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

function mapDocMetadata(row) {
  return {
    id: Number(row.id),
    documentType: row.document_type,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    createdAt: new Date(row.created_at).toISOString(),
  }
}

export function createDoctorCredentialRepository(databaseProvider = getPool) {
  return {
    async listByDoctorId(doctorId) {
      const result = await databaseProvider().query(
        `SELECT id, document_type, filename, mime_type, byte_size, created_at
         FROM doctor_credential_documents
         WHERE doctor_id = $1
         ORDER BY created_at DESC, id DESC`,
        [doctorId],
      )
      return result.rows.map(mapDocMetadata)
    },

    async listByVerificationId(verificationId) {
      const result = await databaseProvider().query(
        `SELECT d.id, d.document_type, d.filename, d.mime_type, d.byte_size, d.created_at
         FROM doctor_verifications v
         JOIN doctor_credential_documents d ON d.doctor_id = v.doctor_id
         WHERE v.id = $1
         ORDER BY d.created_at DESC, d.id DESC`,
        [verificationId],
      )
      return result.rows.map(mapDocMetadata)
    },

    async upload({ doctorId, documentType, filename, mimeType, byteSize, content }) {
      return withTransaction(databaseProvider, async client => {
        const ownerResult = await client.query(
          `SELECT u.id, v.status
           FROM users u
           JOIN doctor_profiles p ON p.user_id = u.id
           LEFT JOIN doctor_verifications v ON v.doctor_id = u.id
           WHERE u.id = $1 AND u.role = 'doctor' AND u.is_enabled = TRUE
           FOR UPDATE OF u, p`,
          [doctorId],
        )
        const owner = ownerResult.rows[0]
        if (!owner) {
          throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled Doctor account is required.')
        }
        if (owner.status === 'approved') {
          throw new AppError(409, 'VERIFICATION_LOCKED', 'Approved credentials are locked and cannot be modified here.')
        }

        const quotaResult = await client.query(
          `SELECT COUNT(*)::int AS count, COALESCE(SUM(byte_size), 0)::bigint AS total_bytes
           FROM doctor_credential_documents
           WHERE doctor_id = $1`,
          [doctorId],
        )
        const count = Number(quotaResult.rows[0].count)
        const totalBytes = Number(quotaResult.rows[0].total_bytes)

        if (count >= doctorCredentialLimits.maxFilesPerDoctor) {
          throw new AppError(409, 'DOCUMENT_LIMIT_EXCEEDED', 'You have reached the maximum of 10 credential documents.')
        }
        if (totalBytes + byteSize > doctorCredentialLimits.maxBytesPerDoctor) {
          throw new AppError(409, 'DOCUMENT_QUOTA_EXCEEDED', 'Uploading this file would exceed your 20 MiB credential storage quota.')
        }

        const insertResult = await client.query(
          `INSERT INTO doctor_credential_documents (
             doctor_id, document_type, filename, mime_type, byte_size, content
           ) VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING id, document_type, filename, mime_type, byte_size, created_at`,
          [doctorId, documentType, filename, mimeType, byteSize, content],
        )
        const doc = insertResult.rows[0]

        await client.query(
          `INSERT INTO doctor_credential_audit_events (
             doctor_id, actor_user_id, document_id, document_type, event_type
           ) VALUES ($1, $1, $2, $3, 'upload')`,
          [doctorId, doc.id, documentType],
        )

        // Bump verification version so any concurrent admin review using a stale
        // snapshot fails with 409 VERIFICATION_CONFLICT and reloads the new files.
        await client.query(
          `UPDATE doctor_verifications
           SET version = version + 1, updated_at = current_timestamp
           WHERE doctor_id = $1 AND status <> 'approved'`,
          [doctorId],
        )

        return mapDocMetadata(doc)
      })
    },

    async downloadForDoctor({ doctorId, documentId }) {
      const result = await databaseProvider().query(
        `SELECT id, document_type, filename, mime_type, byte_size, content
         FROM doctor_credential_documents
         WHERE id = $1 AND doctor_id = $2`,
        [documentId, doctorId],
      )
      return result.rows[0] ?? null
    },

    async deleteForDoctor({ doctorId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const ownerResult = await client.query(
          `SELECT u.id, v.status
           FROM users u
           JOIN doctor_profiles p ON p.user_id = u.id
           LEFT JOIN doctor_verifications v ON v.doctor_id = u.id
           WHERE u.id = $1 AND u.role = 'doctor' AND u.is_enabled = TRUE
           FOR UPDATE OF u, p`,
          [doctorId],
        )
        const owner = ownerResult.rows[0]
        if (!owner) {
          throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled Doctor account is required.')
        }
        if (owner.status === 'approved') {
          throw new AppError(409, 'VERIFICATION_LOCKED', 'Approved credentials are locked and cannot be deleted.')
        }

        const deletedResult = await client.query(
          `DELETE FROM doctor_credential_documents
           WHERE id = $1 AND doctor_id = $2
           RETURNING id, document_type`,
          [documentId, doctorId],
        )
        const deleted = deletedResult.rows[0]
        if (!deleted) return false

        await client.query(
          `INSERT INTO doctor_credential_audit_events (
             doctor_id, actor_user_id, document_id, document_type, event_type
           ) VALUES ($1, $1, $2, $3, 'delete')`,
          [doctorId, deleted.id, deleted.document_type],
        )

        await client.query(
          `UPDATE doctor_verifications
           SET version = version + 1, updated_at = current_timestamp
           WHERE doctor_id = $1 AND status <> 'approved'`,
          [doctorId],
        )
        return true
      })
    },

    async downloadForAdmin({ adminId, verificationId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const result = await client.query(
          `SELECT d.id, d.doctor_id, d.document_type, d.filename, d.mime_type, d.byte_size, d.content
           FROM doctor_verifications v
           JOIN doctor_credential_documents d ON d.doctor_id = v.doctor_id
           WHERE v.id = $1 AND d.id = $2`,
          [verificationId, documentId],
        )
        const doc = result.rows[0]
        if (!doc) return null

        await client.query(
          `INSERT INTO doctor_credential_audit_events (
             doctor_id, actor_user_id, document_id, document_type, event_type
           ) VALUES ($1, $2, $3, $4, 'admin_download')`,
          [doc.doctor_id, adminId, doc.id, doc.document_type],
        )

        return doc
      })
    },
  }
}

export const doctorCredentialRepository = createDoctorCredentialRepository()
