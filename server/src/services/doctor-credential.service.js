import { doctorCredentialRepository } from '../data-access/doctor-credential.repository.js'
import { AppError } from '../errors/app-error.js'
import { validateBinaryDocumentUpload } from '../security/document-validation.js'

const allowedCredentialTypes = new Set([
  'registration_certificate',
  'degree_certificate',
  'specialization_certificate',
  'additional_qualification',
])

export function createDoctorCredentialService(repository = doctorCredentialRepository) {
  return {
    listMine(doctorId) {
      return repository.listByDoctorId(doctorId)
    },

    listForVerification(verificationId) {
      return repository.listByVerificationId(verificationId)
    },

    async upload(doctorId, { documentType, rawFilename, contentType, payload }) {
      if (typeof documentType !== 'string' || !allowedCredentialTypes.has(documentType)) {
        throw new AppError(400, 'CREDENTIAL_TYPE_INVALID', 'Unsupported credential document type')
      }

      const validated = await validateBinaryDocumentUpload({ rawFilename, contentType, payload })
      return repository.upload({
        doctorId,
        documentType,
        ...validated,
      })
    },

    async downloadMine(doctorId, documentId) {
      const doc = await repository.downloadForDoctor({ doctorId, documentId })
      if (!doc) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Credential document not found')
      }
      return doc
    },

    async deleteMine(doctorId, documentId) {
      const deleted = await repository.deleteForDoctor({ doctorId, documentId })
      if (!deleted) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Credential document not found')
      }
      return { deleted: true }
    },

    async downloadForAdmin(adminId, verificationId, documentId) {
      const doc = await repository.downloadForAdmin({ adminId, verificationId, documentId })
      if (!doc) {
        throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Credential document not found')
      }
      return doc
    },
  }
}

export const doctorCredentialService = createDoctorCredentialService()
