import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { useCheckoutMarker } from '../hooks/useCheckoutMarker.js'
import { previewMedicineCheckout, placeMedicineOrder, reconcileMedicineOrder, resumeMedicinePayment, cancelMedicinePayment, getMedicine } from '../lib/api.js'
import { decimalPaise, formatPaise } from '../lib/marketplace-money.js'
import { beginCheckout, finishCheckout, pendingCheckout, cartFingerprint, newCheckoutKey, withCheckoutLock } from '../lib/checkout-attempt.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'
import { MarketplaceFrame, MarketplaceMessage } from '../components/MarketplaceUI.jsx'

const checkoutErrors=['CHECKOUT_PRICE_CHANGED','INSUFFICIENT_STOCK','PRESCRIPTION_ELIGIBILITY_INSUFFICIENT','MEDICINE_UNAVAILABLE','MONETARY_OVERFLOW','CSRF_INVALID','IDEMPOTENCY_KEY_CONFLICT','MARKETPLACE_ACCOUNT_CHANGED','uncertain','reviewHistory','retryStorageError','medicinePaymentCancelled','medicinePaymentFailed','medicinePaymentReview','PAYMENT_PROVIDER_UNAVAILABLE','PAYMENT_NOT_CAPTURED','PAYMENT_ORDER_UNCERTAIN']

export function CheckoutPage() {
  const {currentUser}=useAuth();const owner=String(currentUser.id)
  const cart=useMarketplaceCart();const {m,medicineName}=useMarketplace();const navigate=useNavigate()
  const marker=useCheckoutMarker(owner)
  const fingerprint=cartFingerprint(cart.items)
  const loader=useCallback(async signal=>{
    const items=JSON.parse(fingerprint)
    if(!items.length)return null
    const [result,products]=await Promise.all([previewMedicineCheckout(items,signal,owner),Promise.all(items.map(item=>getMedicine(item.medicineId,signal).then(data=>data.medicine).catch(()=>null)))])
    return {...result,items:result.items.map(item=>{const product=products.find(value=>value?.id===item.medicineId);return {...item,name:product?.name,nameHi:product?.nameHi}})}
  },[fingerprint,owner])
  const preview=useMarketplaceResource(loader)
  const [error,setError]=useState(''),[pending,setPending]=useState(false),[uncertain,setUncertain]=useState(false),[invalidated,setInvalidated]=useState(false)
  const [attemptView,setAttemptView]=useState(null)
  const attempt=useRef(null),unresolved=useRef(false),busy=useRef(false),active=useRef(true),controller=useRef(null)
  useEffect(()=>{active.current=true;return()=>{active.current=false;controller.current?.abort()}},[])
  async function submit() {
    if(busy.current)return
    busy.current=true;setPending(true);setError('')
    try {
      await cart.flush()
      await withCheckoutLock(owner,async()=>{
        if(!active.current)return
        if(!attempt.current){
          if(invalidated||preview.loading||!preview.data?.canPlaceOrder||cartFingerprint(cart.snapshot())!==fingerprint){cart.sync();setInvalidated(true);return}
          const key=newCheckoutKey()
          const payload=Object.freeze({idempotencyKey:key,expectedTotalAmount:preview.data.total,
            items:Object.freeze(preview.data.items.map(item=>Object.freeze({medicineId:item.medicineId,quantity:item.quantity,expectedUnitPrice:item.unitPrice})))})
          beginCheckout(owner,key);attempt.current=payload;setAttemptView({...payload,items:payload.items.map(item=>({...item,name:preview.data.items.find(line=>line.medicineId===item.medicineId)?.name,nameHi:preview.data.items.find(line=>line.medicineId===item.medicineId)?.nameHi}))})
        } else if(pendingCheckout(owner).marker!==attempt.current.idempotencyKey){throw Object.assign(new Error('Review orders'),{code:'reviewHistory'})}
        controller.current=new AbortController()
        const result=await placeMedicineOrder(attempt.current,controller.current.signal,owner)
        if(!isMarketplaceId(result?.order?.id))throw new Error('Uncertain response')
        if(!active.current)return
        const consumed=await cart.consume(attempt.current.items, attempt.current.idempotencyKey)
        if(consumed.ok&&consumed.storageAvailable)finishCheckout(owner,attempt.current.idempotencyKey)
        attempt.current=null
        unresolved.current=false
        setAttemptView(null)
        navigate(`/orders/${result.order.id}`,{replace:true})
      })
    } catch(failure) {
      if(!active.current)return
      // A rejected retry says nothing about an earlier request that may have committed.
      const ambiguous=!failure.paymentReleased&&attempt.current&&(unresolved.current||failure.uncertainOutcome||!failure.status||failure.status>=500||failure.code==='IDEMPOTENCY_KEY_CONFLICT')
      if(ambiguous){unresolved.current=true;setUncertain(true);setError(failure.code==='IDEMPOTENCY_KEY_CONFLICT'?'IDEMPOTENCY_KEY_CONFLICT':'uncertain')}
      else {
        if(attempt.current)finishCheckout(owner,attempt.current.idempotencyKey)
        attempt.current=null;setAttemptView(null);setUncertain(false)
        setError(failure.code??'error');setInvalidated(true)
      }
    } finally {busy.current=false;if(active.current)setPending(false)}
  }
  async function recover() {
    if(busy.current)return
    busy.current=true;setPending(true);setError('')
    try {
      await withCheckoutLock(owner,async()=>{
        const key=pendingCheckout(owner).marker
        if(!key)return
        controller.current=new AbortController()
        let result=await reconcileMedicineOrder(key,controller.current.signal,owner)
        if(!active.current)return
        if(!result.resolved){setError('recoveryNotFound');return}
        if(result.payment&&!result.order){
          if(result.checkout) result=await resumeMedicinePayment(result,controller.current.signal,owner)
          else if(['failed','cancelled','reconciliation_required'].includes(result.payment.status)||new Date(result.payment.expiresAt)<=new Date()){
            result=await cancelMedicinePayment(result.payment.id,controller.current.signal,owner)
            if(!result.order){
              if(!['failed','cancelled','reconciliation_required'].includes(result.payment?.status))throw new Error('Reservation release was not confirmed')
              finishCheckout(owner,key);setError('medicinePaymentReview');preview.retry();return
            }
          }else{setError('medicinePaymentReview');return}
        }
        if(!isMarketplaceId(result.order?.id)||!Array.isArray(result.order.items)||!result.order.items.length
          ||!result.order.items.every(item=>isMarketplaceId(item.medicineId)&&Number.isInteger(item.quantity)&&item.quantity>0&&item.quantity<=1000))throw new Error('Invalid recovery response')
        if(pendingCheckout(owner).marker!==key)throw new Error('Checkout marker changed')
        await cart.flush()
        const consumed=await cart.consume(result.order.items,key)
        if(!consumed.ok||!consumed.storageAvailable||!finishCheckout(owner,key))throw new Error('Recovery cleanup did not persist')
        navigate(`/orders/${result.order.id}`,{replace:true})
      })
    }catch(failure){if(active.current){if(failure.paymentReleased){const key=pendingCheckout(owner).marker;if(key)finishCheckout(owner,key)}setError(['medicinePaymentCancelled','medicinePaymentFailed'].includes(failure.code)?failure.code:'recoveryFailed')}}
    finally{busy.current=false;if(active.current)setPending(false)}
  }
  const lostAttempt=Boolean(marker.marker&&!attemptView)
  const data=attemptView?{items:attemptView.items.map(item=>({...item,unitPrice:item.expectedUnitPrice,lineTotal:formatPaise(decimalPaise(item.expectedUnitPrice)*BigInt(item.quantity)),issues:[]})),total:attemptView.expectedTotalAmount}:(!invalidated?preview.data:null)
  return <MarketplaceFrame><div className="checkout-heading"><p className="marketplace-eyebrow">{m('checkoutIntro')}</p><h1 className="text-3xl font-semibold">{m('checkout')}</h1><p>{m('checkoutHint')}</p><p className="my-3 font-semibold">{m('medicineTestMode')}</p></div><Link className="my-4 inline-block underline" to="/cart">{m('cart')}</Link><section className="marketplace-checkout-review">
    {lostAttempt||!marker.available?<div role="alert"><p>{m(marker.available?'recoveryBlocked':'retryStorageError')}</p><Link className="underline" to="/orders">{m('history')}</Link>
      {marker.available&&<><p className="my-3">{m('recoverOrderHint')}</p><button className="marketplace-primary" disabled={pending} onClick={recover}>{m(pending?'submitting':'recoverOrder')}</button></>}
      {error&&<p className="my-3">{m(['recoveryNotFound','medicinePaymentReview','medicinePaymentCancelled','medicinePaymentFailed'].includes(error)?error:'recoveryFailed')}</p>}
    </div>:<>
      {!cart.items.length&&!attemptView?<p>{m('emptyCart')}</p>:<>
        {!attemptView&&<MarketplaceMessage state={preview}/>}
        {attemptView&&<h2 className="my-3 font-semibold">{m('originalAttempt')}</h2>}
        {data&&<><ul className="space-y-3">{data.items.map(item=><li key={item.medicineId} className="rounded-xl border bg-white p-4"><h2 className="font-semibold">{item.name?medicineName(item):m('cartItem',{id:item.medicineId})}</h2><p>{m('quantity')}: {item.quantity} · {m('unitPrice')}: ₹{item.unitPrice??'—'}</p>{item.lineTotal&&<p>{m('lineTotal')}: ₹{item.lineTotal}</p>}{item.issues?.map(code=><p role="alert" key={code}>{m(code)}</p>)}</li>)}</ul><p className="my-5 text-xl font-semibold">{m('total')}: {data.total===null?'—':`₹${data.total}`}</p>{data.issues?.map(code=><p key={code} role="alert">{m(code)}</p>)}</>}
        {error&&<p role="alert" className="my-3 text-red-800">{m(checkoutErrors.includes(error)?error:'error')}</p>}
        {uncertain&&<><p>{m('recoveryRetryHint')}</p><Link className="my-3 block underline" to="/orders">{m('history')}</Link></>}
        <div className="my-4 flex flex-wrap gap-3">{!attemptView&&<button className="rounded border px-4 py-3" disabled={pending} onClick={()=>{setInvalidated(false);setError('');preview.retry()}}>{m('previewRefresh')}</button>}
          <button className="rounded bg-[#174E43] px-5 py-3 text-white disabled:opacity-40" disabled={pending||(!attemptView&&(invalidated||preview.loading||!preview.data?.canPlaceOrder))||error==='IDEMPOTENCY_KEY_CONFLICT'} onClick={submit}>{m(pending?'submitting':uncertain?'retryOriginal':'confirmOrder')}</button></div>
      </>}
    </>}
  </section></MarketplaceFrame>
}
