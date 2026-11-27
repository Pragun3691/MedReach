import {
  DocumentDataError,
  documentLimits,
  documentRepository,
} from '../data-access/document.repository.js'
import { AppError } from '../errors/app-error.js'

const maxFilenameLength = 120

const extensionMimeMap = new Map([
  ['.pdf', 'application/pdf'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.png', 'image/png'],
])

function stripControlCharacters(value) {
  return Array.from(value)
    .filter(character => {
      const code = character.charCodeAt(0)
      return code >= 0x20 && code !== 0x7F
    })
    .join('')
}

export function sanitizeDocumentFilename(rawFilename) {
  if (typeof rawFilename !== 'string') {
    throw new AppError(400, 'DOCUMENT_FILENAME_REQUIRED', 'A document filename is required')
  }

  let decodedFilename
  try {
    decodedFilename = decodeURIComponent(rawFilename)
  } catch {
    throw new AppError(400, 'DOCUMENT_FILENAME_INVALID', 'Document filename encoding is invalid')
  }

  let cleaned = stripControlCharacters(decodedFilename)
    .replaceAll(/[/\\<>:"|?*;]/g, '')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()

  if (cleaned.length > maxFilenameLength) {
    const dotIndex = cleaned.lastIndexOf('.')
    const extension = dotIndex > 0 ? cleaned.slice(dotIndex) : ''
    if (extension && extension.length <= 16 && maxFilenameLength > extension.length) {
      const stem = cleaned.slice(0, maxFilenameLength - extension.length).trim()
      cleaned = stem ? `${stem}${extension}` : cleaned.slice(0, maxFilenameLength).trim()
    } else {
      cleaned = cleaned.slice(0, maxFilenameLength).trim()
    }
  }

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new AppError(400, 'DOCUMENT_FILENAME_INVALID', 'Document filename is invalid')
  }

  return cleaned
}

export function detectDocumentMimeType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return null
  }

  if (
    buffer.length >= 5
    && buffer[0] === 0x25
    && buffer[1] === 0x50
    && buffer[2] === 0x44
    && buffer[3] === 0x46
    && buffer[4] === 0x2D
  ) {
    return 'application/pdf'
  }

  if (
    buffer.length >= 3
    && buffer[0] === 0xFF
    && buffer[1] === 0xD8
    && buffer[2] === 0xFF
  ) {
    return 'image/jpeg'
  }

  if (
    buffer.length >= 8
    && buffer[0] === 0x89
    && buffer[1] === 0x50
    && buffer[2] === 0x4E
    && buffer[3] === 0x47
    && buffer[4] === 0x0D
    && buffer[5] === 0x0A
    && buffer[6] === 0x1A
    && buffer[7] === 0x0A
  ) {
    return 'image/png'
  }

  return null
}

function normalizeDeclaredContentType(contentType) {
  if (typeof contentType !== 'string') return null
  const mediaType = contentType.split(';', 1)[0].trim().toLowerCase()
  if (!mediaType || mediaType === 'application/octet-stream') return null
  return mediaType
}

function filenameExtensionMime(filename) {
  const dotIndex = filename.lastIndexOf('.')
  if (dotIndex <= 0) return null
  return extensionMimeMap.get(filename.slice(dotIndex).toLowerCase()) ?? null
}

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
      const filename = sanitizeDocumentFilename(rawFilename)

      if (!Buffer.isBuffer(content) || content.length === 0) {
        throw new AppError(400, 'DOCUMENT_EMPTY', 'Document file cannot be empty')
      }
      if (content.length > documentLimits.maxFileBytes) {
        throw new AppError(413, 'DOCUMENT_TOO_LARGE', 'Document must not exceed 2 MiB')
      }

      const detectedMime = detectDocumentMimeType(content)
      if (!detectedMime) {
        throw new AppError(400, 'DOCUMENT_UNSUPPORTED_TYPE', 'Only PDF, JPEG, and PNG documents are supported')
      }

      const normalizedContentType = normalizeDeclaredContentType(declaredContentType)
      if (normalizedContentType && normalizedContentType !== detectedMime) {
        throw new AppError(400, 'DOCUMENT_TYPE_MISMATCH', 'File content does not match the declared media type')
      }

      const extensionMime = filenameExtensionMime(filename)
      if (extensionMime && extensionMime !== detectedMime) {
        throw new AppError(400, 'DOCUMENT_TYPE_MISMATCH', 'File content does not match the filename extension')
      }

      try {
        const row = await repository.createForPatient({
          patientId,
          filename,
          mimeType: detectedMime,
          byteSize: content.length,
          content,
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
