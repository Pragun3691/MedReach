import { useEffect, useLayoutEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { listPrescriptionSync } from '../lib/api.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'
import { validSyncCandidate } from '../lib/prescription-sync.js'
import { pendingCheckout } from '../lib/checkout-attempt.js'
import { serverEvaluationClock } from '../lib/server-time.js'

function PatientSync({ owner, refresh }) {
  const { pathname }=useLocation(), cart=useMarketplaceCart(), {m}=useMarketplace()
  const current=useRef({cart,pathname}), running=useRef(false), active=useRef(true), request=useRef(null), last=useRef(-Infinity), run=useRef(null), warned=useRef(false)
  useLayoutEffect(()=>{
  current.current={cart,pathname}
  function allowed(){return active.current && !/^\/checkout\/?$/.test(current.current.pathname) && document.visibilityState!=='hidden'
    && !document.activeElement?.matches('input,textarea,select,[contenteditable=true]')}
  run.current=async(force=false)=>{
    if(running.current || !allowed() || (!force&&performance.now()-last.current<1500))return
    const marker=pendingCheckout(owner)
    if(!marker.available || marker.marker)return
    last.current=performance.now();running.current=true
    const controller=new AbortController();request.current=controller
    try{
      const candidates=[], cursors=new Set(), evaluations=[];let after, finished=false
      for(let page=0;page<100;page++){
        const result=await listPrescriptionSync({after,patientId:owner,signal:controller.signal})
        if(!active.current||request.current!==controller)return
        const serverNow=serverEvaluationClock(result?.evaluatedAt)
        if(result?.patientId!==owner)throw Object.assign(new Error('Sync account changed'),{code:'MARKETPLACE_ACCOUNT_CHANGED'})
        if(!serverNow)throw new Error('Invalid sync evaluation time')
        evaluations.push(serverNow)
        if(!Array.isArray(result?.items)||result.items.length>50||!result.items.every(validSyncCandidate)||typeof result.hasMore!=='boolean')throw new Error('Invalid sync response')
        candidates.push(...result.items)
        if(!result.hasMore){finished=true;break}
        if(!isMarketplaceId(result.nextAfter)||cursors.has(result.nextAfter)||(after&&BigInt(result.nextAfter)<=BigInt(after)))throw new Error('Invalid cursor')
        cursors.add(result.nextAfter);after=result.nextAfter
      }
      if(!finished)throw new Error('Sync page bound reached')
      // An owned empty page needs neither a storage write nor Web Locks.
      if(!candidates.length){
        if(current.current.cart.syncFeedback?.type==='syncFailed')current.current.cart.dismissSyncFeedback()
        return
      }
      if(!globalThis.navigator?.locks){if(!warned.current){warned.current=true;current.current.cart.setSyncFeedback({type:'syncLocksUnavailable'})}return}
      const evaluation={patientId:owner,evaluatedAt:new Date(Math.max(...evaluations.map(now=>now()))).toISOString()}
      const result=await current.current.cart.synchronize(candidates,evaluation,()=>request.current===controller&&allowed())
      if(active.current&&request.current===controller&&!result.ok&&result.code!=='syncDeferred')current.current.cart.setSyncFeedback({type:result.code})
    }catch(error){
      if(active.current&&request.current===controller&&error.name!=='AbortError'){
        if(['AUTHENTICATION_REQUIRED','ACCOUNT_DISABLED','MARKETPLACE_ACCOUNT_CHANGED'].includes(error.code)){
          if(typeof refresh==='function')await refresh()
        }else current.current.cart.setSyncFeedback({type:'syncFailed'})
      }
    }
    finally{if(request.current===controller)running.current=false}
  }
  },[cart,pathname,owner,refresh])
  useEffect(()=>{
    active.current=true
    const trigger=()=>{void run.current()}
    const resolved=()=>{if(!pendingCheckout(owner).marker)void run.current(true)}
    window.addEventListener('focus',trigger);window.addEventListener('pageshow',trigger);window.addEventListener('online',trigger)
    window.addEventListener('medreach:notifications-changed',trigger);window.addEventListener('medreach:checkout-marker',resolved)
    document.addEventListener('visibilitychange',trigger)
    const storage=event=>{if(event.key===`medreach.marketplace.checkout.pending.${owner}`&&!event.newValue)resolved()}
    window.addEventListener('storage',storage)
    trigger()
    return()=>{active.current=false;request.current?.abort();request.current=null;running.current=false;last.current=-Infinity;window.removeEventListener('focus',trigger);window.removeEventListener('pageshow',trigger);window.removeEventListener('online',trigger);window.removeEventListener('medreach:notifications-changed',trigger);window.removeEventListener('medreach:checkout-marker',resolved);document.removeEventListener('visibilitychange',trigger);window.removeEventListener('storage',storage)}
  },[owner])
  useEffect(()=>{void run.current()},[pathname])
  const feedback=cart.syncFeedback
  if(!feedback || (feedback.type==='syncLocksUnavailable'&&!/^\/(medicines|cart|orders)/.test(pathname)))return null
  return <aside className="prescription-sync-banner" role={feedback.type==='complete'?'status':'alert'} aria-label={m('prescriptionSync')}>
    {feedback.type==='complete'?<><p>{m(feedback.addedProducts?'syncAdded':'syncNoAdd',{count:feedback.addedProducts})}</p>{feedback.skipped>0&&<p>{m('syncPartial')}</p>}</>:<p>{m(feedback.type)}</p>}
    <div><Link to="/cart">{m('viewCart')}</Link>{feedback.type!=='complete'&&feedback.type!=='syncLocksUnavailable'&&feedback.type!=='syncMetadataBlocked'&&<button type="button" onClick={()=>{void run.current(true)}}>{m('retry')}</button>}<button type="button" onClick={cart.dismissSyncFeedback}>{m('dismissSync')}</button></div>
  </aside>
}
export function PrescriptionAutoSync(){
  const {currentUser,status,refresh}=useAuth()
  const safe=typeof currentUser?.id!=='number'||Number.isSafeInteger(currentUser.id)
  const owner=status==='authenticated'&&currentUser?.role==='patient'&&safe?String(currentUser.id):null
  return isMarketplaceId(owner)?<PatientSync key={owner} owner={owner} refresh={refresh}/>:null
}
