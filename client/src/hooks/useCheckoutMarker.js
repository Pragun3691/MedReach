import { useEffect, useState } from 'react'
import { pendingCheckout, pendingCheckoutKey } from '../lib/checkout-attempt.js'

export function useCheckoutMarker(id) {
  const [state,setState]=useState(()=>pendingCheckout(id))
  useEffect(()=>{
    function refresh(event) { if(event.type!=='storage'||event.key===null||event.key===pendingCheckoutKey(id))setState(pendingCheckout(id)) }
    window.addEventListener('storage',refresh);window.addEventListener('medreach:checkout-marker',refresh)
    return ()=>{window.removeEventListener('storage',refresh);window.removeEventListener('medreach:checkout-marker',refresh)}
  },[id])
  return state
}
