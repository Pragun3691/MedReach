import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth.js'
import { cartStorageKey, changeCart, isMarketplaceId } from '../lib/marketplace-cart.js'
import { readCartEnvelope, serializeCartEnvelope, sourceAfterMutation, mergePrescriptionSync } from '../lib/prescription-sync.js'
import { pendingCheckout, withCheckoutLock } from '../lib/checkout-attempt.js'
import { serverEvaluationClock } from '../lib/server-time.js'
import { MarketplaceCartContext } from './marketplace-cart-context.js'

function read(key) {
  if (!key) return { ...readCartEnvelope(null), storageAvailable: true }
  try { return { ...readCartEnvelope(window.localStorage.getItem(key)), storageAvailable: true } }
  catch { return { ...readCartEnvelope(null), storageAvailable: false } }
}
function AccountCart({ patientId, children }) {
  const key = patientId ? cartStorageKey(patientId) : null
  const [state, setState] = useState(() => read(key))
  const current = useRef(state)
  const active = useRef(true)
  const pending = useRef(Promise.resolve())
  const [syncFeedback,setSyncFeedback]=useState(null)
  function publish(next) { current.current = next; setState(next) }
  useEffect(() => {
    active.current = true
    function storage(event) {
      if (event.key === key || event.key === null) publish(read(key))
    }
    window.addEventListener('storage', storage)
    return () => { active.current = false; window.removeEventListener('storage', storage) }
  }, [key])
  function cartLock(work) {
    if (!globalThis.navigator?.locks) return work()
    const result=navigator.locks.request(`medreach-cart-${patientId}`,work).catch(()=>({ok:false,code:'syncStorageUnavailable'}))
    pending.current=result
    return result
  }
  function mutate(operation, id, quantity, maximum = 1000, checkoutKey) {
    if (!key || !active.current) return { ok: false, code: 'patientOnly' }
    return cartLock(()=>writeMutation(operation,id,quantity,maximum,checkoutKey))
  }
  function writeMutation(operation, id, quantity, maximum, checkoutKey) {
    if (!key || !active.current) return { ok: false, code: 'patientOnly' }
    // Re-read before edits to incorporate changes made in another tab where possible.
    const fresh = read(key)
    const base = fresh.storageAvailable && current.current.storageAvailable ? fresh : current.current
    if (checkoutKey && base.settledCheckouts?.includes(checkoutKey)) return {ok:true,storageAvailable:fresh.storageAvailable}
    if (checkoutKey && (typeof checkoutKey !== 'string' || checkoutKey.length < 16 || checkoutKey.length > 100 || (base.settledCheckouts?.length ?? 0) >= 1000)) return {ok:false,code:'retryStorageError'}
    const items = base.items
    const purchased = operation === 'consume' ? new Map(id.map(item => [item.medicineId, item.quantity])) : null
    const result = purchased ? { ok: true, items: items.map(item => ({ ...item, quantity: Math.max(0, item.quantity - (purchased.get(item.medicineId) ?? 0)) })).filter(item => item.quantity > 0) } : changeCart(items, operation, id, quantity)
    if (!result.ok) return result
    if (operation === 'add' && result.items.find(item => item.medicineId === id)?.quantity > maximum) return { ok: false, code: 'invalidQuantity' }
    let storageAvailable = fresh.storageAvailable
    const next={...base,items:result.items,automatic:sourceAfterMutation(base,result.items,operation),
      ...(checkoutKey ? {version:2,settledCheckouts:[...(base.settledCheckouts??[]),checkoutKey]} : {})}
    try { window.localStorage.setItem(key, serializeCartEnvelope(next)) } catch { storageAvailable = false }
    publish({ ...next, storageAvailable })
    return { ok: true, storageAvailable }
  }
  async function synchronize(candidates, evaluation, stillCurrent=()=>true) {
    if (!key || !active.current) return {ok:false,code:'patientOnly'}
    const serverNow=serverEvaluationClock(evaluation?.evaluatedAt)
    if(evaluation?.patientId!==patientId || !serverNow)return {ok:false,code:'syncFailed'}
    if (!globalThis.navigator?.locks) return {ok:false,code:'syncLocksUnavailable'}
    try {
      return await withCheckoutLock(patientId,()=>cartLock(()=>{
        if(!active.current || !stillCurrent() || evaluation.patientId!==patientId)return {ok:false,code:'syncDeferred'}
        const checkout=pendingCheckout(patientId)
        if(!checkout.available || checkout.marker)return {ok:false,code:'syncDeferred'}
        const fresh=read(key)
        if(!fresh.storageAvailable || !current.current.storageAvailable)return {ok:false,code:'syncStorageUnavailable'}
        const result=mergePrescriptionSync(fresh,candidates,serverNow())
        if(!result.ok)return result
        if(!result.newPrescriptions)return result
        try{window.localStorage.setItem(key,serializeCartEnvelope(result.state))}catch{return {ok:false,code:'syncStorageUnavailable'}}
        publish({...result.state,storageAvailable:true})
        if(result.addedProducts || result.skipped)setSyncFeedback({type:'complete',addedProducts:result.addedProducts,skipped:result.skipped})
        return result
      }))
    }catch{return {ok:false,code:'syncDeferred'}}
  }
  const value = { ...state, count: state.items.reduce((count, item) => count + item.quantity, 0),
    synchronize, syncFeedback, setSyncFeedback, dismissSyncFeedback:()=>setSyncFeedback(null), flush:()=>pending.current,
    add: (id, quantity, maximum) => mutate('add', id, quantity, maximum), update: (id, quantity) => mutate('update', id, quantity),
    remove: id => mutate('remove', id), clear: () => mutate('clear'), consume: (items, checkoutKey) => mutate('consume', items, undefined, undefined, checkoutKey),
    sync: () => { if (key && active.current) { const fresh = read(key); if (fresh.storageAvailable) publish(fresh) } },
    snapshot: () => { const fresh = read(key); return fresh.storageAvailable && current.current.storageAvailable ? fresh.items : current.current.items } }
  return <MarketplaceCartContext.Provider value={value}>{children}</MarketplaceCartContext.Provider>
}
export function MarketplaceCartProvider({ children }) {
  const { currentUser, status } = useAuth()
  const safeUserId = typeof currentUser?.id !== 'number' || Number.isSafeInteger(currentUser.id)
  const id = status === 'authenticated' && currentUser?.role === 'patient' && safeUserId ? String(currentUser.id) : null
  const patientId = isMarketplaceId(id) ? id : null
  return <AccountCart key={patientId ?? 'signed-out'} patientId={patientId}>{children}</AccountCart>
}
