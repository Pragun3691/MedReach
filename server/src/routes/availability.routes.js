import { Router } from 'express'
import { createAvailabilityController } from '../controllers/availability.controller.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'

export function createDoctorAvailabilityRouter(service, authenticate) {
  const router = Router()
  const controller = createAvailabilityController(service)

  router.get('/me/availability', authenticate, authorizeRoles('doctor'), controller.listMine)
  router.post('/me/availability', authenticate, authorizeRoles('doctor'), requireCsrf, controller.create)
  router.get('/me/availability/rules', authenticate, authorizeRoles('doctor'), controller.listRecurring)
  router.post('/me/availability/rules', authenticate, authorizeRoles('doctor'), requireCsrf, controller.createRecurring)
  router.delete('/me/availability/rules/:ruleId', authenticate, authorizeRoles('doctor'), requireCsrf, controller.stopRecurring)
  router.get('/me/availability/exceptions', authenticate, authorizeRoles('doctor'), controller.listExceptions)
  router.post('/me/availability/exceptions', authenticate, authorizeRoles('doctor'), requireCsrf, controller.createException)
  router.delete('/me/availability/exceptions/ranges/:rangeId', authenticate, authorizeRoles('doctor'), requireCsrf, controller.removeExceptionRange)
  router.delete('/me/availability/exceptions/:exceptionId', authenticate, authorizeRoles('doctor'), requireCsrf, controller.removeException)
  router.delete('/me/availability/:blockId', authenticate, authorizeRoles('doctor'), requireCsrf, controller.remove)

  return router
}
