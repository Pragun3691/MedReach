import { getPool } from '../db/pool.js'
import { sameBigintId } from '../lib/marketplace-ids.js'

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

    async listForAppointment({ appointmentId, userId, userRole }) {
      if (userRole === 'patient') {
        const result = await databaseProvider().query(
          `SELECT
             a.id AS appointment_id,
             COALESCE(
               jsonb_agg(
                 jsonb_build_object(
                   'id', d.id,
                   'filename', d.filename,
                   'mime_type', d.mime_type,
                   'byte_size', d.byte_size,
                   'created_at', d.created_at,
                   'shared_at', s.shared_at
                 )
                 ORDER BY s.shared_at DESC, d.id DESC
               ) FILTER (WHERE d.id IS NOT NULL),
               '[]'::jsonb
             ) AS documents
           FROM appointments a
           LEFT JOIN appointment_document_shares s
             ON s.appointment_id = a.id
            AND s.patient_id = a.patient_id
            AND s.revoked_at IS NULL
           LEFT JOIN patient_documents d
             ON d.id = s.document_id
            AND d.patient_id = a.patient_id
           WHERE a.id = $1
             AND a.patient_id = $2
           GROUP BY a.id`,
          [appointmentId, userId],
        )
        if (result.rowCount === 0) {
          throw new DocumentDataError('APPOINTMENT_NOT_FOUND')
        }
        return result.rows[0].documents
      }

      const result = await databaseProvider().query(
        `SELECT
           a.id AS appointment_id,
           COALESCE(
             jsonb_agg(
               jsonb_build_object(
                 'id', d.id,
                 'filename', d.filename,
                 'mime_type', d.mime_type,
                 'byte_size', d.byte_size,
                 'created_at', d.created_at,
                 'shared_at', s.shared_at
               )
               ORDER BY s.shared_at DESC, d.id DESC
             ) FILTER (WHERE d.id IS NOT NULL),
             '[]'::jsonb
           ) AS documents
         FROM appointments a
         JOIN slots sl ON sl.id = a.slot_id
         JOIN availability_blocks ab ON ab.id = sl.availability_block_id
         LEFT JOIN consultations c ON c.appointment_id = a.id
         LEFT JOIN appointment_document_shares s
           ON s.appointment_id = a.id
          AND s.patient_id = a.patient_id
          AND s.revoked_at IS NULL
         LEFT JOIN patient_documents d
           ON d.id = s.document_id
          AND d.patient_id = a.patient_id
         WHERE a.id = $1
           AND ab.doctor_id = $2
           AND a.status = 'booked'
           AND c.finished_at IS NULL
         GROUP BY a.id`,
        [appointmentId, userId],
      )
      if (result.rowCount === 0) {
        throw new DocumentDataError('APPOINTMENT_NOT_FOUND')
      }
      return result.rows[0].documents
    },

    async shareWithAppointment({ patientId, appointmentId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const appointmentResult = await client.query(
          `SELECT a.id, a.patient_id, a.status, c.finished_at
           FROM appointments a
           LEFT JOIN consultations c ON c.appointment_id = a.id
           WHERE a.id = $1
           FOR UPDATE OF a`,
          [appointmentId],
        )
        const appointment = appointmentResult.rows[0]
        if (!appointment || !sameBigintId(appointment.patient_id, patientId)) {
          throw new DocumentDataError('APPOINTMENT_NOT_FOUND')
        }
        if (appointment.status !== 'booked' || appointment.finished_at != null) {
          throw new DocumentDataError('APPOINTMENT_NOT_ELIGIBLE_FOR_SHARING')
        }

        const documentResult = await client.query(
          `SELECT id, patient_id, filename, mime_type, byte_size, created_at
           FROM patient_documents
           WHERE id = $1
           FOR UPDATE`,
          [documentId],
        )
        const document = documentResult.rows[0]
        if (!document || !sameBigintId(document.patient_id, patientId)) {
          throw new DocumentDataError('DOCUMENT_NOT_FOUND')
        }

        const existingShareResult = await client.query(
          `SELECT id, shared_at, revoked_at
           FROM appointment_document_shares
           WHERE document_id = $1 AND appointment_id = $2
           FOR UPDATE`,
          [documentId, appointmentId],
        )
        const existingShare = existingShareResult.rows[0]

        let sharedAt
        if (!existingShare) {
          const insertShare = await client.query(
            `INSERT INTO appointment_document_shares (document_id, appointment_id, patient_id)
             VALUES ($1, $2, $3)
             RETURNING shared_at`,
            [documentId, appointmentId, patientId],
          )
          sharedAt = insertShare.rows[0].shared_at
          await insertAuditLog(client, {
            actorUserId: patientId,
            actorRole: 'patient',
            action: 'share',
            documentId,
            appointmentId,
          })
        } else if (existingShare.revoked_at !== null) {
          const reactivateShare = await client.query(
            `UPDATE appointment_document_shares
             SET shared_at = current_timestamp, revoked_at = NULL
             WHERE id = $1
             RETURNING shared_at`,
            [existingShare.id],
          )
          sharedAt = reactivateShare.rows[0].shared_at
          await insertAuditLog(client, {
            actorUserId: patientId,
            actorRole: 'patient',
            action: 'share',
            documentId,
            appointmentId,
          })
        } else {
          sharedAt = existingShare.shared_at
        }

        return {
          ...document,
          shared_at: sharedAt,
        }
      })
    },

    async revokeForAppointment({ patientId, appointmentId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const appointmentResult = await client.query(
          'SELECT id, patient_id FROM appointments WHERE id = $1 FOR UPDATE',
          [appointmentId],
        )
        const appointment = appointmentResult.rows[0]
        if (!appointment || !sameBigintId(appointment.patient_id, patientId)) {
          throw new DocumentDataError('APPOINTMENT_NOT_FOUND')
        }

        const documentResult = await client.query(
          'SELECT id, patient_id FROM patient_documents WHERE id = $1 FOR UPDATE',
          [documentId],
        )
        const document = documentResult.rows[0]
        if (!document || !sameBigintId(document.patient_id, patientId)) {
          throw new DocumentDataError('DOCUMENT_NOT_FOUND')
        }

        const shareResult = await client.query(
          `SELECT id, shared_at, revoked_at
           FROM appointment_document_shares
           WHERE document_id = $1 AND appointment_id = $2
           FOR UPDATE`,
          [documentId, appointmentId],
        )
        const share = shareResult.rows[0]
        if (!share) {
          throw new DocumentDataError('DOCUMENT_NOT_FOUND')
        }

        if (share.revoked_at === null) {
          await client.query(
            `UPDATE appointment_document_shares
             SET revoked_at = GREATEST(current_timestamp, shared_at)
             WHERE id = $1`,
            [share.id],
          )
          await insertAuditLog(client, {
            actorUserId: patientId,
            actorRole: 'patient',
            action: 'revoke',
            documentId,
            appointmentId,
          })
        }

        return true
      })
    },

    async downloadForAppointmentDoctor({ doctorId, appointmentId, documentId }) {
      return withTransaction(databaseProvider, async client => {
        const appointmentResult = await client.query(
          `SELECT a.id, a.patient_id
           FROM appointments a
           JOIN slots sl ON sl.id = a.slot_id
           JOIN availability_blocks ab ON ab.id = sl.availability_block_id
           LEFT JOIN consultations c ON c.appointment_id = a.id
           WHERE a.id = $1
             AND ab.doctor_id = $2
             AND a.status = 'booked'
             AND c.finished_at IS NULL
           FOR SHARE OF a`,
          [appointmentId, doctorId],
        )
        const appointment = appointmentResult.rows[0]
        if (!appointment) {
          return null
        }

        const documentResult = await client.query(
          `SELECT id, filename, mime_type, byte_size, content, created_at
           FROM patient_documents
           WHERE id = $1 AND patient_id = $2
           FOR SHARE`,
          [documentId, appointment.patient_id],
        )
        const document = documentResult.rows[0]
        if (!document) {
          return null
        }

        const shareResult = await client.query(
          `SELECT shared_at
           FROM appointment_document_shares
           WHERE document_id = $1
             AND appointment_id = $2
             AND patient_id = $3
             AND revoked_at IS NULL
           FOR SHARE`,
          [documentId, appointmentId, appointment.patient_id],
        )
        if (shareResult.rowCount === 0) {
          return null
        }

        await insertAuditLog(client, {
          actorUserId: doctorId,
          actorRole: 'doctor',
          action: 'download',
          documentId,
          appointmentId,
        })

        return {
          ...document,
          shared_at: shareResult.rows[0].shared_at,
        }
      })
    },
  }
}

export const documentRepository = createDocumentRepository()
