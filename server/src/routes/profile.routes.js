import { Router } from 'express'
import { createProfileController } from '../controllers/profile.controller.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'

function privateResponses(_request, response, next) {
  response.set('Cache-Control', 'no-store')
  next()
}

export function createPatientProfileRouter(service, authenticate) {
  const router = Router()
  const controller = createProfileController(service)

  router.use(privateResponses, authenticate, authorizeRoles('patient'))
  router.get('/me/profile', controller.getPatientProfile)
  router.patch('/me/profile', requireCsrf, controller.updatePatientProfile)

  return router
}

export function createDoctorProfileRouter(service, authenticate) {
  const router = Router()
  const controller = createProfileController(service)

  router.get('/me/profile', privateResponses, authenticate, authorizeRoles('doctor'), controller.getDoctorProfile)
  router.patch('/me/profile', privateResponses, authenticate, authorizeRoles('doctor'), requireCsrf, controller.updateDoctorProfile)

  return router
}
