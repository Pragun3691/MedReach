import { orderManagementRepository } from '../data-access/order-management.repository.js'

export function createOrderManagementService(repository = orderManagementRepository) {
  return {
    list: (actor, filters) => repository.list(actor, filters),
    get: (actor, id) => repository.get(actor, id),
    transition: (actor, id, status) => repository.transition(actor, id, status),
    cancel: (actor, id, reason) => repository.cancel(actor, id, reason),
  }
}
export const orderManagementService = createOrderManagementService()
