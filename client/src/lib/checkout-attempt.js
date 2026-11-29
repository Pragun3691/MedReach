export const pendingCheckoutKey = id => `medreach.marketplace.checkout.pending.${id}`
export function pendingCheckout(id) {
  try { return { marker: window.localStorage.getItem(pendingCheckoutKey(id)), available: true } }
  catch { return { marker: null, available: false } }
}
export function beginCheckout(id, key) {
  const state = pendingCheckout(id)
  if (!state.available) throw Object.assign(new Error('Retry storage unavailable'), { code: 'retryStorageError' })
  if (state.marker) throw Object.assign(new Error('Review existing checkout'), { code: 'reviewHistory' })
  try { window.localStorage.setItem(pendingCheckoutKey(id), key) } catch { throw Object.assign(new Error('Retry storage unavailable'), { code: 'retryStorageError' }) }
  if (pendingCheckout(id).marker !== key) throw Object.assign(new Error('Concurrent checkout'), { code: 'reviewHistory' })
  window.dispatchEvent(new Event('medreach:checkout-marker'))
}
export function finishCheckout(id, key) {
  if (pendingCheckout(id).marker !== key) return false
  try { window.localStorage.removeItem(pendingCheckoutKey(id)); window.dispatchEvent(new Event('medreach:checkout-marker')); return true } catch { return false }
}
export function newCheckoutKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  const bytes = new Uint8Array(24)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('')
}
export function cartFingerprint(items) {
  return JSON.stringify(items.map(item => ({ medicineId: item.medicineId, quantity: item.quantity })).sort((a,b) => BigInt(a.medicineId) < BigInt(b.medicineId) ? -1 : 1))
}
export async function withCheckoutLock(id, work) {
  if (globalThis.navigator?.locks) return navigator.locks.request(`medreach-checkout-${id}`, { ifAvailable: true }, lock => {
    if (!lock) throw Object.assign(new Error('Checkout in another tab'), { code: 'reviewHistory' })
    return work()
  })
  return work()
}
