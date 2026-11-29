import { defaultPaymentProvider } from './razorpay.service.js'
import { AppError } from '../errors/app-error.js'
import { createHash } from 'node:crypto'
import { compareBigintIds } from '../lib/marketplace-ids.js'
import { formatPaiseToMoney, parseMoneyToPaise } from '../lib/marketplace-money.js'
import { medicineOrderRepository } from '../data-access/medicine-order.repository.js'

export function canonicalCheckout(input) {
  return {
    expectedTotalAmount: formatPaiseToMoney(parseMoneyToPaise(input.expectedTotalAmount)),
    items: input.items.map(item => ({ medicineId: item.medicineId, quantity: item.quantity,
      expectedUnitPrice: formatPaiseToMoney(parseMoneyToPaise(item.expectedUnitPrice)) }))
      .sort((a, b) => compareBigintIds(a.medicineId, b.medicineId)),
  }
}
export function createMedicineOrderService(repository = medicineOrderRepository, provider = defaultPaymentProvider) {
  return {
    async reconcile(patientId, { idempotencyKey }) {
      return repository.reconcile(patientId, idempotencyKey)
    },
    async place(patientId, input) {
      if(provider.getClientConfig().paymentRequired) throw new AppError(409,'MEDICINE_PAYMENT_REQUIRED','Use verified Razorpay Test Mode checkout for medicine orders.')
      const payload = canonicalCheckout(input)
      const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex')
      return repository.place(patientId, input.idempotencyKey, hash, payload)
    },
  }
}
export const medicineOrderService = createMedicineOrderService()
