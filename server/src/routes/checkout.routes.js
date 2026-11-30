import { Router } from 'express'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { requireCsrf } from '../middleware/csrf.js'
import { createCheckoutController } from '../controllers/checkout.controller.js'
import { createMedicineOrderController, createMedicineOrderReconciliationController } from '../controllers/medicine-order.controller.js'
import { parseBigintId } from '../lib/marketplace-ids.js'
import { AppError } from '../errors/app-error.js'

export function createCheckoutRouter(service, authenticate, orders) {
  const router = Router()
  const controller = createCheckoutController(service)
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() }, authenticate, authorizeRoles('patient'))
  // Optional for existing API consumers; current checkout sends this identity fence.
  router.use((req,_res,next)=>{
    const expected=req.get('X-Marketplace-Patient')
    if(expected!==undefined){
      try{if(parseBigintId(expected)===parseBigintId(req.authUser.id))return next()}catch{ /* Fail closed on malformed or unsafe IDs. */ }
      return next(new AppError(409,'MARKETPLACE_ACCOUNT_CHANGED','The signed-in Patient changed. Restore the original account before retrying.'))
    }
    next()
  })
  router.get('/eligibility', controller.eligibility)
  router.get('/prescription-sync', controller.prescriptionSync)
  router.post('/checkout/preview', requireCsrf, controller.preview)
  router.post('/orders', requireCsrf, createMedicineOrderController(orders))
  router.post('/orders/reconcile', requireCsrf, createMedicineOrderReconciliationController(orders))
  return router
}
