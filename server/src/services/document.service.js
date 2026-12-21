import {
  DocumentDataError,
  documentRepository,
} from '../data-access/document.repository.js'
import { AppError } from '../errors/app-error.js'

import { validateBinaryDocumentUpload } from '../security/document-validation.js'
export { sanitizeDocumentFilename, detectDocumentMimeType } from '../security/document-validation.js'

function mapDocumentMetadata(row) {
  return {
    id: Number(row.id),
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    createdAt: row.created_at,
    ...(row.shared_at ? { sharedAt: row.shared_at } : {}),
  }
}

function translateDataError(error) {
  if (!(error instanceof DocumentDataError)) throw error

  const errors = {
    PATIENT_PROFILE_NOT_FOUND: [403, 'PATIENT_PROFILE_REQUIRED', 'A patient profile is required for this action'],
    DOCUMENT_COUNT_LIMIT_EXCEEDED: [409, 'DOCUMENT_COUNT_LIMIT_EXCEEDED', 'You can store at most 10 medical documents'],
    PATIENT_QUOTA_EXCEEDED: [409, 'PATIENT_QUOTA_EXCEEDED', 'Your medical document storage limit of 20 MiB has been reached'],
    GLOBAL_QUOTA_EXCEEDED: [507, 'GLOBAL_QUOTA_EXCEEDED', 'Medical document storage capacity is temporarily full'],
    APPOINTMENT_NOT_FOUND: [404, 'APPOINTMENT_NOT_FOUND', 'Appointment not found'],
    DOCUMENT_NOT_FOUND: [404, 'DOCUMENT_NOT_FOUND', 'Document not found'],
    APPOINTMENT_NOT_ELIGIBLE_FOR_SHARING: [409, 'APPOINTMENT_NOT_ELIGIBLE_FOR_SHARING', 'Documents can only be shared with an active booked appointment'],
  }

  const mapped = errors[error.code]
  if (!mapped) throw error
  throw new AppError(mapped[0], mapped[1], mapped[2])
}

export function createDocumentService(repository = documentRepository) {
  return {
    async upload(patientId, { rawFilename, declaredContentType, content }) {
      let validated
      try {
        validated = await validateBinaryDocumentUpload({ rawFilename, contentType: declaredContentType, payload: content })
      } catch (error) {
        if(error.code==='UNSUPPORTED_DOCUMENT_TYPE') throw new AppError(400,'DOCUMENT_UNSUPPORTED_TYPE',error.message)
        if(['DOCUMENT_TYPE_MISMATCH','DOCUMENT_EXTENSION_MISMATCH'].includes(error.code)) throw new AppError(400,'DOCUMENT_TYPE_MISMATCH',error.message)
        throw error
      }
      try {
        const row = await repository.createForPatient({
          patientId,
          ...validated,
        })
        return mapDocumentMetadata(row)
      } catch (error) {
        translateDataError(error)
      }
    },

    async listMine(patientId) {
      const rows = await repository.listForPatient(patientId)
      return rows.map(mapDocumentMetadata)
    },

    async downloadMine(patientId, documentId) {
      const row = await repository.downloadForPatient({ patientId, documentId })
      if (!row) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found')
      }

      return {
        ...mapDocumentMetadata(row),
        content: row.content,
      }
    },

    async deleteMine(patientId, documentId) {
      const deleted = await repository.deleteForPatient({ patientId, documentId })
      if (!deleted) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found')
      }
    },

    async listForAppointment(appointmentId, user) {
      try {
        const rows = await repository.listForAppointment({
          appointmentId,
          userId: user.id,
          userRole: user.role,
        })
        return rows.map(mapDocumentMetadata)
      } catch (error) {
        translateDataError(error)
      }
    },

    async shareForAppointment(patientId, appointmentId, documentId) {
      try {
        const row = await repository.shareWithAppointment({
          patientId,
          appointmentId,
          documentId,
        })
        return mapDocumentMetadata(row)
      } catch (error) {
        translateDataError(error)
      }
    },

    async shareBatchForAppointment(patientId, appointmentId, documentIds) {
      try {
        const rows = await repository.shareDocumentsWithAppointment({ patientId, appointmentId, documentIds })
        return rows.map(mapDocumentMetadata)
      } catch (error) {
        translateDataError(error)
      }
    },

    async revokeForAppointment(patientId, appointmentId, documentId) {
      try {
        await repository.revokeForAppointment({
          patientId,
          appointmentId,
          documentId,
        })
      } catch (error) {
        translateDataError(error)
      }
    },

    async downloadForAppointmentDoctor(doctorId, appointmentId, documentId) {
      const row = await repository.downloadForAppointmentDoctor({
        doctorId,
        appointmentId,
        documentId,
      })
      if (!row) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found')
      }

      return {
        ...mapDocumentMetadata(row),
        content: row.content,
      }
    },
  }
}

export const documentService = createDocumentService()
