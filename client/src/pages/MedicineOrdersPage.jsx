import { useCallback } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { useCheckoutMarker } from '../hooks/useCheckoutMarker.js'
import { finishCheckout } from '../lib/checkout-attempt.js'
import { listMedicineOrders } from '../lib/api.js'
import { MarketplaceFrame, MarketplaceMessage } from '../components/MarketplaceUI.jsx'
import { MedicineOrderStatus } from '../components/MedicineOrderUI.jsx'
import { medicineOrderStatuses } from '../lib/medicine-order.js'

export function MedicineOrdersPage() {
  const {currentUser}=useAuth();const owner=String(currentUser.id)
  const {m,locale,language}=useMarketplace();const [params,setParams]=useSearchParams();const navigate=useNavigate()
  const status=medicineOrderStatuses.includes(params.get('status'))?params.get('status'):''
  const value=Number(params.get('offset')??0),offset=Number.isSafeInteger(value)&&value>=0?value:0
  const loader=useCallback(signal=>listMedicineOrders({status,offset,limit:10},signal),[status,offset])
  const state=useMarketplaceResource(loader);const marker=useCheckoutMarker(owner)
  function page(next){const query=new URLSearchParams(params);query.set('offset',String(next));setParams(query)}
  return <MarketplaceFrame><h1 className="text-3xl font-semibold">{m('history')}</h1>
    <label className="my-5 block">{m('orderFilter')}<select className="ml-3 rounded border bg-white p-3" value={status} onChange={event=>setParams(event.target.value?{status:event.target.value}:{})}><option value="">{m('all')}</option>{medicineOrderStatuses.map(value=><option value={value} key={value}>{m(value)}</option>)}</select></label>
    <MarketplaceMessage state={state}/>
    {state.data&&!state.data.items.length&&<p>{m('orderEmpty')}</p>}
    {state.data&&<><ul className="space-y-4">{state.data.items.map(order=><li key={order.id} className="rounded-xl border bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-semibold">{m('orderTitle',{id:order.id})}</h2><MedicineOrderStatus status={order.status}/></div>
      <time dateTime={order.createdAt}>{new Intl.DateTimeFormat(locale,{dateStyle:'medium',timeStyle:'short'}).format(new Date(order.createdAt))}</time>
      <p>{order.items.map(item=>`${language==='hi'?item.medicineNameHi||item.medicineName:item.medicineName} × ${item.quantity}`).join(' · ')}</p>
      <p className="font-semibold">{m('total')}: ₹{order.totalAmount}</p><Link className="mt-3 inline-block underline" to={`/orders/${order.id}`}>{m('viewOrder')}</Link>
    </li>)}</ul><nav className="my-6 flex gap-4" aria-label={m('orderPagination')}><button className="rounded border p-3 disabled:opacity-40" disabled={!offset} onClick={()=>page(Math.max(0,offset-10))}>{m('previous')}</button><button className="rounded border p-3 disabled:opacity-40" disabled={offset+10>=state.data.total} onClick={()=>page(offset+10)}>{m('next')}</button></nav>
      {marker.marker&&<section role="alert" className="rounded border border-amber-300 bg-amber-50 p-5"><p>{m('reviewHistory')}</p>{!status&&offset===0?<button className="mt-3 rounded border p-3" onClick={()=>{
        if(window.confirm(m('reviewedConfirm'))&&finishCheckout(owner,marker.marker))navigate('/checkout')
      }}>{m('reviewedOrders')}</button>:<Link to="/orders" className="underline">{m('history')}</Link>}</section>}
    </>}
  </MarketplaceFrame>
}
