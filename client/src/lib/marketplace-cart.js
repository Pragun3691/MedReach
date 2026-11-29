export function isMarketplaceId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n
}
export const cartStorageKey = patientId => `medreach.marketplace.cart.${patientId}`
export function validCartItems(items) {
  if (!Array.isArray(items) || items.length > 50) return false
  const seen = new Set()
  for (const item of items) {
    if (!item || Object.keys(item).some(key => !['medicineId','quantity'].includes(key)) || !isMarketplaceId(item.medicineId)
      || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000 || seen.has(item.medicineId)) return false
    seen.add(item.medicineId)
  }
  return true
}
export function parseStoredCart(raw) {
  try {
    const value = JSON.parse(raw ?? '[]')
    const items = value?.version === 2 ? value.items : value
    return validCartItems(items) ? items : []
  } catch { return [] }
}
export function changeCart(items, operation, medicineId, quantity) {
  if (operation === 'clear') return { ok: true, items: [] }
  if (!isMarketplaceId(medicineId)) return { ok: false, code: 'invalidQuantity' }
  if (operation === 'remove') return { ok: true, items: items.filter(item => item.medicineId !== medicineId) }
  const previous = items.find(item => item.medicineId === medicineId)
  const nextQuantity = operation === 'add' ? (previous?.quantity ?? 0) + quantity : quantity
  if (!Number.isInteger(quantity) || quantity < 1 || !Number.isInteger(nextQuantity) || nextQuantity < 1 || nextQuantity > 1000) return { ok: false, code: 'invalidQuantity' }
  if (!previous && items.length >= 50) return { ok: false, code: 'capacity' }
  return { ok: true, items: previous ? items.map(item => item.medicineId === medicineId ? { medicineId, quantity: nextQuantity } : item) : [...items, { medicineId, quantity: nextQuantity }] }
}
