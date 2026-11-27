import { documentIdSchema } from '../validation/document.schemas.js'

function safeAsciiFallback(filename) {
  const ascii = filename
    .replaceAll(/[^\x20-\x7E]/g, '_')
    .replaceAll(/["\\/;]/g, '_')
    .trim()
  return ascii || 'document'
}

function encodeRfc5987(filename) {
  return encodeURIComponent(filename).replaceAll(
    /['()*!]/g,
    character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )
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

      const fallback = safeAsciiFallback(document.filename)
      const encoded = encodeRfc5987(document.filename)

      response.status(200)
      response.set('Content-Type', document.mimeType)
      response.set('Content-Length', String(document.byteSize))
      response.set('Content-Disposition', `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`)
      response.set('X-Content-Type-Options', 'nosniff')
      response.send(document.content)
    },

    async deleteMine(request, response) {
      const documentId = documentIdSchema.parse(request.params.documentId)
      await service.deleteMine(request.authUser.id, documentId)
      response.status(204).end()
    },
  }
}
