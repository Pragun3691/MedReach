import { isMarketplaceId } from './marketplace-cart.js'

export function groupPrescriptionMedicines(items) {
  const groups = new Map()
  const seen = new Set()
  for (const item of items) {
    if (!isMarketplaceId(item.medicineId) || !Number.isInteger(item.authorizedQuantity) || item.authorizedQuantity < 1 || item.authorizedQuantity > 1000) continue
    const key = String(item.id)
    if (seen.has(key)) continue
    seen.add(key)
    const group = groups.get(item.medicineId) ?? { medicineId: item.medicineId, items: [], authorizedQuantity: 0 }
    group.items.push(item)
    group.authorizedQuantity += item.authorizedQuantity
    groups.set(item.medicineId, group)
  }
  return [...groups.values()]
}

// Deduplicate entitlement rows by their immutable prescription ID. Never add the
// aggregate and appointment-scoped quantities together: one contains the other.
export function remainingEntitlement(eligibility, allowedIds, now) {
  if (!eligibility?.available || !eligibility.requiresPrescription) return 0n
  const unique = new Map()
  for (const row of eligibility.prescriptions ?? []) {
    if (!isMarketplaceId(row.prescriptionItemId) || (allowedIds && !allowedIds.has(row.prescriptionItemId))
      || !/^\d+$/.test(row.remainingQuantity) || !(Date.parse(row.expiresAt) > now)) continue
    const quantity = BigInt(row.remainingQuantity)
    const previous = unique.get(row.prescriptionItemId)
    unique.set(row.prescriptionItemId, previous === undefined || quantity < previous ? quantity : previous)
  }
  const reported = /^\d+$/.test(eligibility.remainingQuantity) ? BigInt(eligibility.remainingQuantity) : 0n
  const total = [...unique.values()].reduce((sum, quantity) => sum + quantity, 0n)
  return total < reported ? total : reported
}

export function prescriptionCartAllowance(group, product, scoped, aggregate, cartItems, now = Date.now()) {
  const existing = cartItems.find(item => item.medicineId === group.medicineId)?.quantity ?? 0
  const ids = new Set(group.items.map(item => String(item.id)))
  const scopedRemaining = remainingEntitlement(scoped, ids, now)
  const aggregateRemaining = remainingEntitlement(aggregate, null, now)
  const base = { existing, scopedRemaining: scopedRemaining.toString(), aggregateRemaining: aggregateRemaining.toString() }
  if (!product?.isActive || !scoped?.available || !aggregate?.available) return { ...base, maximum: 0, addable: 0, reason: 'unavailable' }
  const stocks = [product.stockQuantity, scoped.stockQuantity, aggregate.stockQuantity]
  if (!stocks.every(value => Number.isInteger(value) && value >= 0)) return { ...base, maximum: 0, addable: 0, reason: 'unavailable' }
  let maximum = Math.min(1000, group.authorizedQuantity, ...stocks)
  if (product.prescriptionClassification === 'prescription_only') {
    maximum = Math.min(maximum, Number(scopedRemaining > 1000n ? 1000n : scopedRemaining), Number(aggregateRemaining > 1000n ? 1000n : aggregateRemaining))
  }
  const addable = Math.max(0, maximum - existing)
  const capacity = existing === 0 && cartItems.length >= 50
  const reason = capacity ? 'capacity' : addable ? null : Math.min(...stocks) === 0 ? 'outOfStock'
    : product.prescriptionClassification === 'prescription_only' && (scopedRemaining === 0n || aggregateRemaining === 0n) ? 'noEntitlement' : 'cartLimit'
  return { ...base, maximum, addable: capacity ? 0 : addable, reason }
}
