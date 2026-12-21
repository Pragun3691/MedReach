import { appointmentIdSchema } from '../validation/appointment.schemas.js'
import { appointmentDocumentBatchSchema, documentIdSchema } from '../validation/document.schemas.js'

import { formatAttachmentDisposition, untrustedDocumentHeaders } from '../security/document-validation.js'

function sendDocumentDownload(response, document) {

  response.status(200)
  response.set('Content-Type', document.mimeType)
  response.set('Content-Length', String(document.byteSize))
  response.set('Content-Disposition', formatAttachmentDisposition(document.filename))
  response.set(untrustedDocumentHeaders)
  response.send(document.content)
}

export function createDocumentController(service) {
  return {
    async upload(request, response) {
      const document = await service.upload(request.authUser.id, {
        rawFilename: request.get('X-Document-Filename'),
        declaredContentType: request.get('Content-Type'),
        content: request.body,
      })
      response.status(201).json({ document })
    },

    async listMine(request, response) {
      const documents = await service.listMine(request.authUser.id)
      response.status(200).json({ documents })
    },

    async downloadMine(request, response) {
      const documentId = documentIdSchema.parse(request.params.documentId)
      const document = await service.downloadMine(request.authUser.id, documentId)
      sendDocumentDownload(response, document)
    },

    async deleteMine(request, response) {
      const documentId = documentIdSchema.parse(request.params.documentId)
      await service.deleteMine(request.authUser.id, documentId)
      response.status(204).end()
    },

    async listForAppointment(request, response) {
      const appointmentId = appointmentIdSchema.parse(request.params.appointmentId)
      const documents = await service.listForAppointment(appointmentId, request.authUser)
      response.status(200).json({ documents })
    },

    async shareForAppointment(request, response) {
      const appointmentId = appointmentIdSchema.parse(request.params.appointmentId)
      const documentId = documentIdSchema.parse(request.params.documentId)
      const document = await service.shareForAppointment(request.authUser.id, appointmentId, documentId)
      response.status(200).json({ document })
    },

    async shareBatchForAppointment(request, response) {
      const appointmentId = appointmentIdSchema.parse(request.params.appointmentId)
      const { documentIds } = appointmentDocumentBatchSchema.parse(request.body)
      const documents = await service.shareBatchForAppointment(request.authUser.id, appointmentId, documentIds)
      response.status(200).json({ documents })
    },

    async revokeForAppointment(request, response) {
      const appointmentId = appointmentIdSchema.parse(request.params.appointmentId)
      const documentId = documentIdSchema.parse(request.params.documentId)
      await service.revokeForAppointment(request.authUser.id, appointmentId, documentId)
      response.status(204).end()
    },

    async downloadForAppointment(request, response) {
      const appointmentId = appointmentIdSchema.parse(request.params.appointmentId)
      const documentId = documentIdSchema.parse(request.params.documentId)
      const document = await service.downloadForAppointmentDoctor(request.authUser.id, appointmentId, documentId)
      sendDocumentDownload(response, document)
    },
  }
}
