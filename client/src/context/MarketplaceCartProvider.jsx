import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth.js'
import { cartStorageKey, changeCart, isMarketplaceId, parseStoredCart } from '../lib/marketplace-cart.js'
import { MarketplaceCartContext } from './marketplace-cart-context.js'

function read(key) {
  if (!key) return { items: [], storageAvailable: true }
  try { return { items: parseStoredCart(window.localStorage.getItem(key)), storageAvailable: true } }
  catch { return { items: [], storageAvailable: false } }
}
function AccountCart({ patientId, children }) {
  const key = patientId ? cartStorageKey(patientId) : null
  const [state, setState] = useState(() => read(key))
  const current = useRef(state)
  const active = useRef(true)
  function publish(next) { current.current = next; setState(next) }
  useEffect(() => {
    active.current = true
    function storage(event) {
      if (event.key === key || event.key === null) publish(read(key))
    }
    window.addEventListener('storage', storage)
    return () => { active.current = false; window.removeEventListener('storage', storage) }
  }, [key])
  function mutate(operation, id, quantity, maximum = 1000) {
    if (!key || !active.current) return { ok: false, code: 'patientOnly' }
    // Re-read before edits to incorporate changes made in another tab where possible.
    const fresh = read(key)
    const items = fresh.storageAvailable && current.current.storageAvailable ? fresh.items : current.current.items
    const result = changeCart(items, operation, id, quantity)
    if (!result.ok) return result
    if (operation === 'add' && result.items.find(item => item.medicineId === id)?.quantity > maximum) return { ok: false, code: 'invalidQuantity' }
    let storageAvailable = fresh.storageAvailable
    try { window.localStorage.setItem(key, JSON.stringify(result.items)) } catch { storageAvailable = false }
    publish({ items: result.items, storageAvailable })
    return { ok: true }
  }
  const value = { ...state, count: state.items.reduce((count, item) => count + item.quantity, 0),
    add: (id, quantity, maximum) => mutate('add', id, quantity, maximum), update: (id, quantity) => mutate('update', id, quantity),
    remove: id => mutate('remove', id), clear: () => mutate('clear') }
  return <MarketplaceCartContext.Provider value={value}>{children}</MarketplaceCartContext.Provider>
}
export function MarketplaceCartProvider({ children }) {
  const { currentUser, status } = useAuth()
  const safeUserId = typeof currentUser?.id !== 'number' || Number.isSafeInteger(currentUser.id)
  const id = status === 'authenticated' && currentUser?.role === 'patient' && safeUserId ? String(currentUser.id) : null
  const patientId = isMarketplaceId(id) ? id : null
  return <AccountCart key={patientId ?? 'signed-out'} patientId={patientId}>{children}</AccountCart>
}
