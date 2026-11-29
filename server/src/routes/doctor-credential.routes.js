import { createDocumentUploadConcurrencyGuard } from '../middleware/document-upload-concurrency.js'
import express, { Router } from 'express'
import { z } from 'zod'
import { AppError } from '../errors/app-error.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { formatAttachmentDisposition, maxBinaryDocumentBytes, untrustedDocumentHeaders } from '../security/document-validation.js'
import { verificationIdSchema } from '../validation/verification.schemas.js'

const positiveIntIdSchema = z.coerce.number().int().positive()

const allowedUploadMediaTypes = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'application/octet-stream',
])

function privateResponses(_request, response, next) {
  response.set('Cache-Control', 'no-store')
  next()
}

function sendBinaryAttachment(response, doc) {
  response.set({
    ...untrustedDocumentHeaders,
    'Content-Type': doc.mime_type,
    'Content-Length': String(doc.byte_size),
    'Content-Disposition': formatAttachmentDisposition(doc.filename),
    'X-Content-Type-Options': 'nosniff',
  })
  response.status(200).send(doc.content)
}

function requireSupportedUploadContentType(request, _response, next) {
  const rawContentType = request.get('Content-Type')
  const mediaType = typeof rawContentType === 'string'
    ? rawContentType.split(';', 1)[0].trim().toLowerCase()
    : ''

  if (!allowedUploadMediaTypes.has(mediaType)) {
    next(new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported document media type'))
    return
  }
  next()
}


export function createDoctorCredentialRouter(service, authenticate, { maxConcurrentUploads = 4 } = {}) {
  const router = Router()
  const guardUpload = createDocumentUploadConcurrencyGuard(maxConcurrentUploads)
  const uploadLimiter = createRateLimiter({ windowMs: 60_000, max: 30,
    keyGenerator: request => `doctor-credential:${request.authUser.id}`, message: 'Too many credential uploads. Retry shortly.' })
  const parseRawUpload = express.raw({
    type: () => true,
    limit: maxBinaryDocumentBytes,
    inflate: false,
  })

  router.use(privateResponses, authenticate, authorizeRoles('doctor'))

  router.get('/', async (request, response) => {
    const documents = await service.listMine(request.authUser.id)
    response.status(200).json({ documents })
  })

  router.post(
    '/',
    requireCsrf,
    uploadLimiter,
    requireSupportedUploadContentType,
    guardUpload(async (request, response) => {
      await new Promise((resolve, reject) => {
        parseRawUpload(request, response, error => {
          if (error) {
            if (error?.type === 'encoding.unsupported') {
              reject(new AppError(415, 'UNSUPPORTED_CONTENT_ENCODING', 'Compressed document uploads are not supported'))
              return
            }
            if (error?.type === 'entity.too.large' || error?.status === 413) {
              reject(new AppError(413, 'DOCUMENT_TOO_LARGE', 'Document must not exceed 2 MiB'))
              return
            }
            reject(error)
            return
          }
          resolve()
        })
      })

      const document = await service.upload(request.authUser.id, {
        documentType: request.get('X-Credential-Type'),
        rawFilename: request.get('X-Document-Filename'),
        contentType: request.get('Content-Type'),
        payload: request.body,
      })

      response.status(201).json({ document })
    }),
  )

  router.get('/:documentId/download', async (request, response) => {
    const documentId = positiveIntIdSchema.parse(request.params.documentId)
    const doc = await service.downloadMine(request.authUser.id, documentId)
    sendBinaryAttachment(response, doc)
  })

  router.delete('/:documentId', requireCsrf, async (request, response) => {
    const documentId = positiveIntIdSchema.parse(request.params.documentId)
    const result = await service.deleteMine(request.authUser.id, documentId)
    response.status(200).json(result)
  })

  return router
}

export function createAdminCredentialRouter(service, authenticate) {
  const router = Router()
  router.use(privateResponses, authenticate, authorizeRoles('admin'))

  router.get('/:verificationId/documents', async (request, response) => {
    const verificationId = verificationIdSchema.parse(request.params.verificationId)
    const documents = await service.listForVerification(verificationId)
    response.status(200).json({ documents })
  })

  router.get('/:verificationId/documents/:documentId/download', async (request, response) => {
    const verificationId = verificationIdSchema.parse(request.params.verificationId)
    const documentId = positiveIntIdSchema.parse(request.params.documentId)
    const doc = await service.downloadForAdmin(request.authUser.id, verificationId, documentId)
    sendBinaryAttachment(response, doc)
  })

  return router
}
