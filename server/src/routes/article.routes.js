import { Router } from 'express'
import { createRateLimiter } from '../middleware/rate-limit.js'
import { createArticleController } from '../controllers/article.controller.js'
import {
  createArticleCoverUploadMiddleware,
  createInFlightUploadLimiter,
} from '../middleware/article-cover-upload.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'

function noStore(_request, response, next) {
  response.set('Cache-Control', 'no-store')
  next()
}

export function createPublicArticleRouter(service) {
  const router = Router()
  const controller = createArticleController(service)

  router.use(noStore)
  router.get('/categories', controller.listCategories)
  router.get('/', controller.listPublic)
  router.get('/:id/cover', controller.getPublicCover)
  router.get('/:id', controller.getPublicById)

  return router
}

export function createDoctorArticleRouter(service, authenticate, { maxConcurrentCoverUploads = 4 } = {}) {
  const router = Router()
  const controller = createArticleController(service)
  const uploadLimiter = createInFlightUploadLimiter({ maxConcurrent: maxConcurrentCoverUploads })
  const coverUploadMiddleware = createArticleCoverUploadMiddleware()
  const coverRateLimiter = createRateLimiter({ windowMs: 60_000, max: 30,
    keyGenerator: request => `article-cover:${request.authUser.id}`, message: 'Too many cover uploads. Retry shortly.' })

  router.use(noStore, authenticate, authorizeRoles('doctor'))
  router.get('/', controller.listForDoctor)
  router.post('/', requireCsrf, controller.createDraft)
  router.get('/:id/cover', controller.getCoverForDoctor)
  router.post(
    '/:id/cover',
    requireCsrf,
    controller.preliminaryCoverUploadCheck,
    coverRateLimiter,
    uploadLimiter,
    coverUploadMiddleware,
    controller.uploadCover,
  )
  router.delete('/:id/cover', requireCsrf, controller.removeCover)
  router.get('/:id', controller.getForDoctor)
  router.patch('/:id', requireCsrf, controller.update)
  router.post('/:id/submit', requireCsrf, controller.submit)
  router.post('/:id/withdraw', requireCsrf, controller.withdraw)

  return router
}

export function createAdminArticleRouter(service, authenticate) {
  const router = Router()
  const controller = createArticleController(service)

  router.use(noStore, authenticate, authorizeRoles('admin'))
  router.get('/', controller.listForAdmin)
  router.get('/:id/cover', controller.getCoverForAdmin)
  router.get('/:id', controller.getForAdmin)
  router.post('/:id/approve', requireCsrf, controller.approve)
  router.post('/:id/reject', requireCsrf, controller.reject)
  router.post('/:id/archive', requireCsrf, controller.archive)
  router.get('/:id/revisions', controller.listRevisionsForAdmin)
  router.get('/:id/moderation-events', controller.listModerationEventsForAdmin)

  return router
}
