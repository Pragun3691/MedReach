import { Router } from 'express'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createCheckoutController } from '../controllers/checkout.controller.js'

export function createCheckoutRouter(service, authenticate) {
  const router = Router()
  const controller = createCheckoutController(service)
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() }, authenticate, authorizeRoles('patient'))
  router.get('/eligibility', controller.eligibility)
  router.post('/checkout/preview', requireCsrf, controller.preview)
  return router
}
