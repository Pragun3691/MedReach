import express, { Router } from 'express'
import { createDocumentController } from '../controllers/document.controller.js'
import { AppError } from '../errors/app-error.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'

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

function createUploadConcurrencyGuard(maxConcurrentUploads = defaultMaxConcurrentUploads) {
  let activeUploads = 0

  return function guardConcurrentUploads(handler) {
    return async function guardedUploadPipeline(request, response, next) {
      if (activeUploads >= maxConcurrentUploads) {
        response.set('Retry-After', '1')
        next(new AppError(429, 'TOO_MANY_CONCURRENT_UPLOADS', 'Too many uploads in progress. Please try again shortly.'))
        return
      }

      activeUploads += 1
      let released = false
      let processing = false
      let closed = false

      const release = () => {
        if (!released) {
          released = true
          activeUploads -= 1
        }
      }

      response.once('finish', release)
      response.once('close', () => {
        closed = true
        if (!processing) {
          release()
        }
      })

      try {
        processing = true
        await handler(request, response, next)
      } catch (error) {
        next(error)
      } finally {
        processing = false
        if (closed || response.writableEnded) {
          release()
        }
      }
    }
  }
}

export function createDocumentRouter(service, authenticate, { maxConcurrentUploads = defaultMaxConcurrentUploads } = {}) {
  const router = Router()
  const controller = createDocumentController(service)
  const guardUpload = createUploadConcurrencyGuard(maxConcurrentUploads)
  const parseRawUpload = express.raw({
    type: () => true,
    limit: maxDocumentBytes,
    inflate: false,
  })

  router.use(privateResponses, authenticate, authorizeRoles('patient'))

  router.post(
    '/',
    requireCsrf,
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
