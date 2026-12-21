import { paymentIdParamSchema, paymentOrderCreateSchema, paymentReconcileSchema, paymentVerifySchema } from '../validation/payment.schemas.js'

export function createPaymentController(service) {
  return {
    config(_request, response) {
      response.set('Cache-Control', 'no-store').json(service.getClientConfig())
    },

    async listMine(request, response) {
      const payments = await service.listMine(request.authUser.id)
      response.set('Cache-Control', 'no-store').json({ payments })
    },

    async getMine(request, response) {
      const paymentId = paymentIdParamSchema.parse(request.params.paymentId)
      const payment = await service.getMine(request.authUser.id, paymentId)
      response.set('Cache-Control', 'no-store').json({ payment })
    },

    async createOrder(request, response) {
      const input = paymentOrderCreateSchema.parse(request.body)
      const result = await service.createOrder({
        patientId: request.authUser.id,
        patientName: request.authUser.fullName,
        slotId: input.slotId,
        idempotencyKey: input.idempotencyKey,
        paymentId: input.paymentId,
        resume: input.resume,
      })
      response.set('Cache-Control', 'no-store').status(201).json(result)
    },

    async verify(request, response) {
      const input = paymentVerifySchema.parse(request.body)
      const result = await service.verifyAndConfirm({
        patientId: request.authUser.id,
        patientName: request.authUser.fullName,
        ...input,
      })
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async reconcile(request, response) {
      const input = paymentReconcileSchema.parse(request.body)
      const result = await service.reconcile({
        patientId: request.authUser.id,
        patientName: request.authUser.fullName,
        ...input,
      })
      response.set('Cache-Control', 'no-store').json(result)
    },

    async cancelCheckout(request, response) {
      const paymentId = paymentIdParamSchema.parse(request.params.paymentId)
      const result = await service.cancelCheckout({
        patientId: request.authUser.id,
        paymentId,
      })
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },

    async webhook(request, response) {
      const rawBodyBuffer = Buffer.isBuffer(request.body)
        ? request.body
        : Buffer.from(typeof request.body === 'string' ? request.body : '')
      const signature = request.get('X-Razorpay-Signature') ?? ''
      const eventIdHeader = request.get('X-Razorpay-Event-Id') ?? ''
      const result = await service.handleWebhook({ rawBodyBuffer, signature, eventIdHeader })
      response.status(200).json(result)
    },

    async listAdminRefunds(request, response) {
      const status = typeof request.query?.status === 'string' ? request.query.status : undefined
      const payments = await service.listAdminRefunds({ status })
      response.set('Cache-Control', 'no-store').status(200).json({ payments })
    },

    async issueAdminRefund(request, response) {
      const paymentId = paymentIdParamSchema.parse(request.params.paymentId)
      const result = await service.issueAdminRefund({
        paymentId,
        adminId: request.authUser.id,
      })
      response.set('Cache-Control', 'no-store').status(200).json(result)
    },
  }
}
