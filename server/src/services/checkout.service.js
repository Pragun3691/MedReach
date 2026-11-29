import { checkoutRepository } from '../data-access/checkout.repository.js'
import { parseBigintId } from '../lib/marketplace-ids.js'
import { calculateLineTotalPaise, formatPaiseToMoney, parseMoneyToPaise, sumPaise, MarketplaceMoneyError } from '../lib/marketplace-money.js'

function eligibilityItems(ids, snapshot) {
  const products = new Map(snapshot.medicines.map(row => [parseBigintId(row.id), row]))
  return ids.map(medicineId => {
    const product = products.get(medicineId)
    const available = Boolean(product?.is_active)
    const requiresPrescription = product ? product.prescription_classification === 'prescription_only' : null
    const prescriptions = available && requiresPrescription ? snapshot.prescriptions
      .filter(row => row.medicine_id === medicineId && BigInt(row.remaining_quantity) > 0n)
      .map(row => ({ prescriptionItemId: parseBigintId(row.prescription_item_id), completedAt: row.completed_at,
        expiresAt: row.expires_at, remainingQuantity: row.remaining_quantity })) : []
    return { medicineId, available, stockQuantity: available ? product.stock_quantity : null, requiresPrescription,
      remainingQuantity: requiresPrescription ? prescriptions.reduce((sum, row) => sum + BigInt(row.remainingQuantity), 0n).toString() : null,
      prescriptions }
  })
}

export function createCheckoutService(repository = checkoutRepository, clock = () => new Date()) {
  return {
    async prescriptionSync(patientId, query) {
      const now = clock().toISOString()
      const rows = await repository.syncCandidates(patientId, query, now)
      const page = rows.slice(0, query.limit)
      const ids = [...new Set(page.map(row => parseBigintId(row.medicine_id)))]
      const eligible = ids.length ? eligibilityItems(ids, await repository.snapshot(patientId, ids, undefined, now)) : []
      return { patientId: parseBigintId(patientId), evaluatedAt: now, advisory: true, hasMore: rows.length > query.limit,
        nextAfter: rows.length > query.limit ? parseBigintId(page.at(-1).prescription_item_id) : null,
        items: page.map(row => {
          const medicineId = parseBigintId(row.medicine_id)
          const item = eligible.find(value => value.medicineId === medicineId)
          // Exact immutable item ID scopes this entitlement to its owned completed consultation.
          const scoped = item?.prescriptions.find(value => value.prescriptionItemId === parseBigintId(row.prescription_item_id))
          return { consultationId: parseBigintId(row.consultation_id), appointmentId: parseBigintId(row.appointment_id),
            prescriptionItemId: parseBigintId(row.prescription_item_id), medicineId,
            authorizedQuantity: row.authorized_quantity, completedAt: row.completed_at, expiresAt: row.expires_at,
            available: Boolean(item?.available), stockQuantity: item?.stockQuantity ?? 0,
            requiresPrescription: item?.requiresPrescription ?? null,
            remainingQuantity: item?.requiresPrescription ? scoped?.remainingQuantity ?? '0' : String(row.authorized_quantity),
            aggregateRemainingQuantity: item?.requiresPrescription ? item.remainingQuantity : null }
        }) }
    },
    async eligibility(patientId, { medicineIds, appointmentId }) {
      const now = clock().toISOString()
      const snapshot = await repository.snapshot(patientId, medicineIds, appointmentId, now)
      return { evaluatedAt: now, items: eligibilityItems(medicineIds, snapshot) }
    },
    async preview(patientId, { items }) {
      const now = clock().toISOString()
      const snapshot = await repository.snapshot(patientId, items.map(item => item.medicineId), undefined, now)
      const eligible = eligibilityItems(items.map(item => item.medicineId), snapshot)
      const products = new Map(snapshot.medicines.map(row => [parseBigintId(row.id), row]))
      const amounts = []
      const issues = []
      const lines = items.map((item, index) => {
        const product = products.get(item.medicineId)
        const entitlement = eligible[index]
        const itemIssues = []
        if (!entitlement.available) itemIssues.push('MEDICINE_UNAVAILABLE')
        else {
          if (product.stock_quantity < item.quantity) itemIssues.push('INSUFFICIENT_STOCK')
          if (entitlement.requiresPrescription && BigInt(entitlement.remainingQuantity) < BigInt(item.quantity)) itemIssues.push('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT')
        }
        let unitPrice = null
        let lineTotal = null
        if (entitlement.available) {
          try {
            const price = parseMoneyToPaise(product.price)
            unitPrice = formatPaiseToMoney(price)
            const amount = calculateLineTotalPaise(price, item.quantity)
            lineTotal = formatPaiseToMoney(amount)
            amounts.push(amount)
          } catch (error) {
            if (!(error instanceof MarketplaceMoneyError)) throw error
            itemIssues.push('MONETARY_OVERFLOW')
          }
        }
        return { ...item, unitPrice, lineTotal, issues: itemIssues }
      })
      let total = null
      try { total = formatPaiseToMoney(sumPaise(amounts)) } catch (error) {
        if (!(error instanceof MarketplaceMoneyError)) throw error
        issues.push('MONETARY_OVERFLOW')
      }
      if (lines.some(line => line.lineTotal === null)) total = null
      return { evaluatedAt: now, advisory: true, canPlaceOrder: issues.length === 0 && lines.every(line => line.issues.length === 0), items: lines, total, issues }
    },
  }
}
export const checkoutService = createCheckoutService()
