import { orderListSchema, orderIdSchema, orderStatusSchema, patientOrderCancellationSchema, adminOrderCancellationSchema } from '../validation/order-management.schemas.js'

export function createOrderManagementController(service) {
  return {
    async list(req, res) { res.json(await service.list(req.authUser, orderListSchema.parse(req.query))) },
    async get(req, res) { res.json({ order: await service.get(req.authUser, orderIdSchema.parse(req.params.orderId)) }) },
    async transition(req, res) { res.json({ order: await service.transition(req.authUser, orderIdSchema.parse(req.params.orderId), orderStatusSchema.parse(req.body).status) }) },
    async cancel(req, res) {
      const schema = req.authUser.role === 'admin' ? adminOrderCancellationSchema : patientOrderCancellationSchema
      res.json({ order: await service.cancel(req.authUser, orderIdSchema.parse(req.params.orderId), schema.parse(req.body ?? {}).reason) })
    },
  }
}
