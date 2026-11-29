import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { getMedicine, getMedicineEligibility } from '../lib/api.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { MarketplaceFrame, MarketplaceMessage, MedicineImage, MarketplaceEmpty } from '../components/MarketplaceUI.jsx'
import { decimalPaise, formatPaise } from '../lib/marketplace-money.js'

function CartQuantity({ item, update, invalid }) {
  const {m}=useMarketplace();const [draft,setDraft]=useState({quantity:item.quantity,value:String(item.quantity)})
  if(draft.quantity!==item.quantity)setDraft({quantity:item.quantity,value:String(item.quantity)})
  const value=draft.value
  async function adjust(delta){const quantity=item.quantity+delta;const result=await update(item.medicineId,quantity);invalid(!result.ok)}
  return <div><label className="marketplace-muted" htmlFor={`cart-quantity-${item.medicineId}`}>{m('quantity')}</label><div className="cart-quantity"><button type="button" aria-label={m('decreaseQuantity')} disabled={item.quantity<=1} onClick={()=>adjust(-1)}>−</button><input id={`cart-quantity-${item.medicineId}`} type="number" min="1" max="1000" step="1" value={value} onChange={async event=>{
    setDraft({quantity:item.quantity,value:event.target.value});const quantity=Number(event.target.value)
    if(!Number.isInteger(quantity)||quantity<1||quantity>1000){invalid(true);return}
    const result=await update(item.medicineId,quantity);invalid(!result.ok)
  }}/><button type="button" aria-label={m('increaseQuantity')} disabled={item.quantity>=1000} onClick={()=>adjust(1)}>+</button></div></div>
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
function exactLineTotal(product,quantity){try{return formatPaise(decimalPaise(product.price)*BigInt(quantity))}catch{return '—'}}
export function CartPage() {
  const cart=useMarketplaceCart();const {m,medicineName}=useMarketplace()
  const [invalidEdits,setInvalidEdits]=useState({})
  const serialized=JSON.stringify(cart.items.map(item=>item.medicineId))
  const loader=useCallback(async signal=>{
    const ids=JSON.parse(serialized)
    if(!ids.length)return []
    const [products,eligibility]=await Promise.all([
      Promise.all(ids.map(id=>getMedicine(id,signal).then(data=>data.medicine).catch(error=>{if(error.status===404)return null;throw error}))),
      getMedicineEligibility(ids,{signal}),
    ])
    return ids.map((medicineId,index)=>({medicineId,product:products[index],eligibility:eligibility.items.find(row=>row.medicineId===medicineId)}))
  },[serialized])
  const state=useMarketplaceResource(loader)
  const {rows,estimate,overflow}=summarize((state.data??[]).map(row=>({...row,item:cart.items.find(item=>item.medicineId===row.medicineId)})))
  const valid=cart.items.length>0&&!state.loading&&!state.error&&!overflow&&rows.every(row=>!row.issues.length)&&cart.items.every(item=>!invalidEdits[item.medicineId])
  const automaticRows=rows.filter(row=>(cart.automatic[row.item.medicineId]??0)>0),manualRows=rows.filter(row=>!(cart.automatic[row.item.medicineId]??0))
  const groupedRows=[{heading:'fromPrescription',empty:!automaticRows.length},...automaticRows,{heading:'addedByYou',empty:!manualRows.length},...manualRows]
  return <MarketplaceFrame><h1 className="text-3xl font-semibold">{m('cartTitle')}</h1><Link className="my-4 inline-block underline" to="/medicines">{m('continueShopping')}</Link>
    {!cart.items.length?<MarketplaceEmpty title="emptyCart" hint="cartHint"/>:<>
      <MarketplaceMessage state={state}/>
      <p className="marketplace-muted">{m('sourceAdvisory')}</p><div className="cart-layout"><section className="cart-products">{groupedRows.map(row=>{
        if(row.heading)return <div key={row.heading} className="cart-source-heading"><h2>{m(row.heading)}</h2>{row.empty&&<p className="marketplace-muted">{m(row.heading==='fromPrescription'?'noPrescriptionCart':'noManualCart')}</p>}</div>
        const {item,product,eligibility,issues}=row
        const automatic=cart.automatic[item.medicineId]??0
        return <article className="cart-row" key={item.medicineId}>
        {product&&<MedicineImage product={product}/>}<div><h2 className="text-xl font-semibold">{product?medicineName(product):m('cartItem',{id:item.medicineId})}</h2>
          {automatic>0&&<><span className="prescription-source">{m('prescriptionSource')}</span><p>{m('sourceQuantities',{automatic,manual:item.quantity-automatic})}</p></>}
          {product&&<p>{m('unitPrice')}: ₹{product.price}</p>}
          {product&&<><p className="marketplace-muted">{m(product.sellingUnit)}</p><p className="cart-line-total">{m('lineTotal')}: ₹{exactLineTotal(product,item.quantity)}</p></>}
          {product?.prescriptionClassification==='prescription_only'&&<p>{m('remaining',{count:eligibility?.remainingQuantity??'0'})}</p>}
          {issues.map(code=><p role="alert" className="text-red-800" key={code}>{m(code)}</p>)}
          {invalidEdits[item.medicineId]&&<p role="alert">{m('invalidQuantity')}</p>}
        </div><div className="space-y-3"><CartQuantity item={item} update={cart.update} invalid={invalid=>setInvalidEdits(previous=>({...previous,[item.medicineId]:invalid}))}/>
          <button className="rounded border px-3 py-2" onClick={()=>cart.remove(item.medicineId)}>{m('remove')}</button></div>
      </article>})}<button className="rounded border px-4 py-3" onClick={()=>{if(window.confirm(m('clearConfirm')))cart.clear()}}>{m('clearCart')}</button></section>
      <aside className="cart-summary"><h2>{m('orderSummary')}</h2><p className="marketplace-muted">{m('itemCount',{count:cart.count})}</p>
      {!state.loading&&!state.error&&<p className="my-5 text-xl font-semibold">{m('estimatedTotal')}: {overflow||rows.some(row=>row.issues.includes('MEDICINE_UNAVAILABLE'))?'—':`₹${formatPaise(estimate)}`}</p>}
        {valid?<Link className="marketplace-primary" to="/checkout">{m('proceed')}</Link>:<button disabled className="marketplace-primary">{m('proceed')}</button>}<p className="marketplace-muted mt-4">{m('summaryHint')}</p></aside></div>
    </>}
    {!cart.storageAvailable&&<p role="alert">{m('storageWarning')}</p>}
  </MarketplaceFrame>
}
