import { placeOrderSchema } from '../validation/checkout.schemas.js'

export function createMedicineOrderController(service) {
  return async (request, response) => {
    const result = await service.place(request.authUser.id, placeOrderSchema.parse(request.body))
    response.status(result.idempotentReplay ? 200 : 201).json(result)
  }
}
