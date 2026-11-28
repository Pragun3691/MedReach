import { Router } from 'express'
import { createArticleController } from '../controllers/article.controller.js'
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
  router.get('/:id', controller.getPublicById)

  return router
}

export function createDoctorArticleRouter(service, authenticate) {
  const router = Router()
  const controller = createArticleController(service)

  router.use(noStore, authenticate, authorizeRoles('doctor'))
  router.get('/', controller.listForDoctor)
  router.post('/', requireCsrf, controller.createDraft)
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
  router.get('/:id', controller.getForAdmin)
  router.post('/:id/approve', requireCsrf, controller.approve)
  router.post('/:id/reject', requireCsrf, controller.reject)
  router.post('/:id/archive', requireCsrf, controller.archive)
  router.get('/:id/revisions', controller.listRevisionsForAdmin)
  router.get('/:id/moderation-events', controller.listModerationEventsForAdmin)

  return router
}
