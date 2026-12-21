import { createDocumentUploadConcurrencyGuard } from '../middleware/document-upload-concurrency.js'
import express, { Router } from 'express'
import { createDocumentController } from '../controllers/document.controller.js'
import { AppError } from '../errors/app-error.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createRateLimiter } from '../middleware/rate-limit.js'

const maxDocumentBytes = 2 * 1024 * 1024
const defaultMaxConcurrentUploads = 4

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

function handleRawUploadError(error, _request, _response, next) {
  if (error?.type === 'encoding.unsupported') {
    next(new AppError(415, 'UNSUPPORTED_CONTENT_ENCODING', 'Compressed document uploads are not supported'))
    return
  }
  if (error?.type === 'entity.too.large' || error?.status === 413) {
    next(new AppError(413, 'DOCUMENT_TOO_LARGE', 'Document must not exceed 2 MiB'))
    return
  }
  next(error)
}


export function createDocumentRouter(service, authenticate, { maxConcurrentUploads = defaultMaxConcurrentUploads } = {}) {
  const router = Router()
  const controller = createDocumentController(service)
  const guardUpload = createDocumentUploadConcurrencyGuard(maxConcurrentUploads)
  const uploadLimiter = createRateLimiter({ windowMs: 60_000, max: 30,
    keyGenerator: request => `patient-document:${request.authUser.id}`, message: 'Too many document uploads. Retry shortly.' })
  const parseRawUpload = express.raw({
    type: () => true,
    limit: maxDocumentBytes,
    inflate: false,
  })

  router.use(privateResponses, authenticate, authorizeRoles('patient'))

  router.post(
    '/',
    requireCsrf,
    uploadLimiter,
    requireSupportedUploadContentType,
    guardUpload(async (request, response, next) => {
      await new Promise((resolve, reject) => {
        parseRawUpload(request, response, error => {
          if (error) {
            reject(error)
            return
          }
          resolve()
        })
      }).catch(error => {
        let forwarded = error
        handleRawUploadError(error, request, response, mapped => {
          forwarded = mapped
        })
        throw forwarded
      })

      await controller.upload(request, response, next)
    }),
  )
  router.get('/me', controller.listMine)
  router.get('/:documentId/download', controller.downloadMine)
  router.delete('/:documentId', requireCsrf, controller.deleteMine)

  return router
}

export function createAppointmentDocumentRouter(service, authenticate) {
  const router = Router()
  const controller = createDocumentController(service)

  router.get(
    '/:appointmentId/documents',
    privateResponses,
    authenticate,
    authorizeRoles('patient', 'doctor'),
    controller.listForAppointment,
  )
  router.post(
    '/:appointmentId/documents/share',
    privateResponses,
    authenticate,
    authorizeRoles('patient'),
    requireCsrf,
    controller.shareBatchForAppointment,
  )
  router.post(
    '/:appointmentId/documents/:documentId/share',
    privateResponses,
    authenticate,
    authorizeRoles('patient'),
    requireCsrf,
    controller.shareForAppointment,
  )
  router.delete(
    '/:appointmentId/documents/:documentId/share',
    privateResponses,
    authenticate,
    authorizeRoles('patient'),
    requireCsrf,
    controller.revokeForAppointment,
  )
  router.get(
    '/:appointmentId/documents/:documentId/download',
    privateResponses,
    authenticate,
    authorizeRoles('doctor'),
    controller.downloadForAppointment,
  )

  return router
}
