import { Router } from 'express'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createMedicineController } from '../controllers/medicine.controller.js'

export function createMedicineRouter(service, authenticate) {
  const router = Router()
  const controller = createMedicineController(service)
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, authenticate)
  router.get('/', authorizeRoles('patient', 'doctor', 'admin'), controller.listCatalog)
  router.get('/:medicineId', authorizeRoles('patient', 'doctor', 'admin'), controller.getCatalogItem)
  return router
}

export function createAdminMedicineRouter(service, authenticate) {
  const router = Router()
  const controller = createMedicineController(service)
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store')
    next()
  }, authenticate, authorizeRoles('admin'))
  router.get('/', controller.listAdmin)
  router.post('/', requireCsrf, controller.create)
  router.patch('/:medicineId', requireCsrf, controller.update)
  return router
}
