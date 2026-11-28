import { Router } from 'express'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createOrderManagementController } from '../controllers/order-management.controller.js'

export function createOrderManagementRouter(service, authenticate, role) {
  const router = Router()
  const controller = createOrderManagementController(service)
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() }, authenticate, authorizeRoles(role))
  router.get('/', controller.list)
  router.get('/:orderId', controller.get)
  router.post('/:orderId/cancel', requireCsrf, controller.cancel)
  if (role === 'admin') router.patch('/:orderId/status', requireCsrf, controller.transition)
  return router
}
