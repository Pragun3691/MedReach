import { MedicinePaymentStatus } from '../components/MedicinePaymentUI.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getMedicineOrder, cancelMedicineOrder } from '../lib/api.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { MarketplaceFrame, MarketplaceMessage } from '../components/MarketplaceUI.jsx'
import { MedicineOrderSnapshot, MedicineOrderStatus, MedicineOrderTimeline } from '../components/MedicineOrderUI.jsx'

function Detail({orderId}) {
  const {m}=useMarketplace()
  const loader=useCallback(signal=>getMedicineOrder(orderId,signal),[orderId])
  const state=useMarketplaceResource(loader)
  const [showCancel,setShowCancel]=useState(false),[confirmed,setConfirmed]=useState(false),[reason,setReason]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false)
  const busy=useRef(false),active=useRef(true),controller=useRef(null)
  useEffect(()=>{active.current=true;return()=>{active.current=false;controller.current?.abort()}},[])
  async function cancel(event) {
    event.preventDefault()
    if(busy.current||!confirmed||!state.data?.order.canCancel)return
    busy.current=true;setPending(true);setError('');controller.current=new AbortController()
    try {
      await cancelMedicineOrder(orderId,reason,controller.current.signal)
      if(!active.current)return
      setShowCancel(false);state.retry();window.dispatchEvent(new Event('medreach:notifications-changed'))
    }catch(failure){if(active.current){setError(failure.code??'error');if(failure.status===409){setShowCancel(false);state.retry()}}}
    finally{busy.current=false;if(active.current)setPending(false)}
  }
  const order=state.data?.order
  return <MarketplaceFrame><Link className="my-4 inline-block underline" to="/orders">{m('history')}</Link>
    {state.error?.status===404?<p role="alert">{m('orderMissing')}</p>:<MarketplaceMessage state={state}/>}
    {order&&<><h1 className="mb-3 text-3xl font-semibold">{m('orderTitle',{id:order.id})}</h1><MedicineOrderStatus status={order.status}/><MedicinePaymentStatus payment={order.payment}/><MedicineOrderTimeline order={order}/><MedicineOrderSnapshot order={order}/>
      {order.cancellationReason&&<p>{m('cancellationReason')}: {order.cancellationReason}</p>}
      {order.canCancel&&!showCancel&&<button className="rounded border border-red-300 px-4 py-3" onClick={()=>{setShowCancel(true);setConfirmed(false)}}>{m('cancelOrder')}</button>}
      {order.canCancel&&showCancel&&<form className="space-y-4 rounded-xl border border-red-200 bg-white p-5" onSubmit={cancel} aria-label={m('cancelOrder')}><p>{m('cancelWarning')}</p><label className="block">{m('reasonOptional')}<textarea className="mt-2 block w-full rounded border p-3" maxLength={1000} value={reason} onChange={event=>setReason(event.target.value)}/></label>
        <label className="flex items-start gap-3"><input className="mt-1" type="checkbox" required checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{m('confirmCancellation')}</label>
        <button className="rounded bg-red-800 px-4 py-3 text-white disabled:opacity-40" disabled={!confirmed||pending}>{m(pending?'cancelling':'submitCancellation')}</button><button className="ml-4 rounded border p-3" type="button" disabled={pending} onClick={()=>setShowCancel(false)}>{m('keepOrder')}</button></form>}
    </>}
    {error&&<p className="my-4 text-red-800" role="alert">{m(['MEDICINE_ORDER_STATE_CONFLICT','INVENTORY_OVERFLOW','CSRF_INVALID'].includes(error)?error:'error')}</p>}
  </MarketplaceFrame>
}
export function MedicineOrderDetailPage(){const {orderId}=useParams();return <Detail key={orderId} orderId={orderId}/>}
