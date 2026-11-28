import { checkoutPreviewSchema, eligibilityQuerySchema } from '../validation/checkout.schemas.js'

export function createCheckoutController(service) {
  return {
    async eligibility(request, response) {
      response.json(await service.eligibility(request.authUser.id, eligibilityQuerySchema.parse(request.query)))
    },
    async preview(request, response) {
      response.json(await service.preview(request.authUser.id, checkoutPreviewSchema.parse(request.body)))
    },
  }
}
