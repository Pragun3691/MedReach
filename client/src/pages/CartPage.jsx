import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMedicine, getMedicineEligibility } from '../lib/api.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { MarketplaceFrame, MarketplaceMessage, MedicineImage } from '../components/MarketplaceUI.jsx'
import { decimalPaise, formatPaise } from '../lib/marketplace-money.js'

function CartQuantity({ item, update, invalid }) {
  const {m}=useMarketplace();const [value,setValue]=useState(String(item.quantity))
  return <label>{m('quantity')}<input className="block w-24 rounded border p-2" type="number" min="1" max="1000" step="1" value={value} onChange={event=>{
    setValue(event.target.value);const quantity=Number(event.target.value)
    if(!Number.isInteger(quantity)||quantity<1||quantity>1000){invalid(true);return}
    const result=update(item.medicineId,quantity);invalid(!result.ok)
  }}/></label>
}
function summarize(data) {
  let estimate=0n,overflow=false
  const rows=[]
  for(const row of data){
    const issues=[]
    if(!row.product||!row.product.isActive||row.eligibility?.available===false)issues.push('MEDICINE_UNAVAILABLE')
    else {
      if(Math.min(row.product.stockQuantity,row.eligibility?.stockQuantity??row.product.stockQuantity)<row.item.quantity)issues.push('INSUFFICIENT_STOCK')
      if(row.product.prescriptionClassification==='prescription_only'&&BigInt(row.eligibility?.remainingQuantity??'0')<BigInt(row.item.quantity))issues.push('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT')
      try{estimate+=decimalPaise(row.product.price)*BigInt(row.item.quantity);formatPaise(estimate)}catch{overflow=true;issues.push('MONETARY_OVERFLOW')}
    }
    rows.push({...row,issues})
  }
  return {rows,estimate,overflow}
}
export function CartPage() {
  const cart=useMarketplaceCart();const {m,medicineName}=useMarketplace()
  const [invalidEdits,setInvalidEdits]=useState({})
  const serialized=JSON.stringify(cart.items)
  const loader=useCallback(async signal=>{
    const items=JSON.parse(serialized)
    if(!items.length)return []
    const [products,eligibility]=await Promise.all([
      Promise.all(items.map(item=>getMedicine(item.medicineId,signal).then(data=>data.medicine).catch(error=>{if(error.status===404)return null;throw error}))),
      getMedicineEligibility(items.map(item=>item.medicineId),{signal}),
    ])
    return items.map((item,index)=>({item,product:products[index],eligibility:eligibility.items.find(row=>row.medicineId===item.medicineId)}))
  },[serialized])
  const state=useMarketplaceResource(loader)
  const {rows,estimate,overflow}=summarize(state.data??[])
  const valid=cart.items.length>0&&!state.loading&&!state.error&&!overflow&&rows.every(row=>!row.issues.length)&&cart.items.every(item=>!invalidEdits[item.medicineId])
  return <MarketplaceFrame><h1 className="text-3xl font-semibold">{m('cartTitle')}</h1><Link className="my-4 inline-block underline" to="/medicines">{m('continueShopping')}</Link>
    {!cart.items.length?<p role="status">{m('emptyCart')}</p>:<>
      <MarketplaceMessage state={state}/>
      {rows.map(({item,product,eligibility,issues})=><article className="mb-4 grid gap-4 rounded-xl border bg-white p-5 sm:grid-cols-[140px_1fr_auto]" key={item.medicineId}>
        {product&&<MedicineImage product={product}/>}<div><h2 className="text-xl font-semibold">{product?medicineName(product):m('cartItem',{id:item.medicineId})}</h2>
          {product&&<p>{m('unitPrice')}: ₹{product.price}</p>}
          {product?.prescriptionClassification==='prescription_only'&&<p>{m('remaining',{count:eligibility?.remainingQuantity??'0'})}</p>}
          {issues.map(code=><p role="alert" className="text-red-800" key={code}>{m(code)}</p>)}
          {invalidEdits[item.medicineId]&&<p role="alert">{m('invalidQuantity')}</p>}
        </div><div className="space-y-3"><CartQuantity key={`${item.medicineId}:${item.quantity}`} item={item} update={cart.update} invalid={invalid=>setInvalidEdits(previous=>({...previous,[item.medicineId]:invalid}))}/>
          <button className="rounded border px-3 py-2" onClick={()=>cart.remove(item.medicineId)}>{m('remove')}</button></div>
      </article>)}
      {!state.loading&&!state.error&&<p className="my-5 text-xl font-semibold">{m('estimatedTotal')}: {overflow||rows.some(row=>row.issues.includes('MEDICINE_UNAVAILABLE'))?'—':`₹${formatPaise(estimate)}`}</p>}
      <div className="flex flex-wrap gap-4"><button className="rounded border px-4 py-3" onClick={()=>{if(window.confirm(m('clearConfirm')))cart.clear()}}>{m('clearCart')}</button>
        {valid?<Link className="rounded bg-[#174E43] px-5 py-3 text-white" to="/checkout">{m('proceed')}</Link>:<button disabled className="rounded bg-slate-200 px-5 py-3">{m('proceed')}</button>}</div>
    </>}
    {!cart.storageAvailable&&<p role="alert">{m('storageWarning')}</p>}
  </MarketplaceFrame>
}
