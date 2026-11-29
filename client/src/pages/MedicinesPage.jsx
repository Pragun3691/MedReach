import { useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listMedicines } from '../lib/api.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { medicineCategories } from '../i18n/marketplace-messages.js'
import { MarketplaceFrame, MarketplaceMessage, MedicineImage, PurchaseControls } from '../components/MarketplaceUI.jsx'

export function MedicinesPage() {
  const [params, setParams] = useSearchParams()
  const { m, medicineName } = useMarketplace()
  const offsetValue = Number(params.get('offset') ?? 0)
  const offset = Number.isSafeInteger(offsetValue) && offsetValue >= 0 ? offsetValue : 0
  const query = new URLSearchParams()
  for (const key of ['q','category','prescriptionClassification','inStock']) if (params.get(key)) query.set(key, params.get(key))
  query.set('limit', '12'); query.set('offset', String(offset))
  const queryString = query.toString()
  const loader = useCallback(signal => listMedicines(Object.fromEntries(new URLSearchParams(queryString)), signal), [queryString])
  const state = useMarketplaceResource(loader)
  function search(event) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) if (String(value).trim()) next.set(key, String(value).trim())
    setParams(next)
  }
  function page(nextOffset) { const next = new URLSearchParams(params); next.set('offset', String(nextOffset)); setParams(next) }
  function filter(key,value) { const next=new URLSearchParams(params); next.delete('offset'); if(value)next.set(key,value);else next.delete(key);setParams(next) }
  const applied=['q','category','prescriptionClassification','inStock'].filter(key=>params.get(key))
  const filterLabel=key=>key==='q'?params.get(key):m(key==='inStock'?(params.get(key)==='true'?'inStock':'outOfStock'):params.get(key))
  const fieldClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700'
  return <MarketplaceFrame>
    <section className="medicine-banner"><div><p className="marketplace-eyebrow">{m('workspace')}</p><h1>{m('title')}</h1><h2>{m('shopIntro')}</h2><p>{m('shopSubtitle')}</p></div><svg viewBox="0 0 120 120" aria-hidden="true" fill="none"><rect x="26" y="20" width="69" height="88" rx="13" stroke="currentColor" strokeWidth="2"/><path d="M45 20V11h31v9M61 45v39M42 64h38" stroke="currentColor" strokeWidth="5" strokeLinecap="round"/></svg></section>
    <form key={params.toString()} onSubmit={search} className="medicine-search">
      <label className="medicine-search-query text-sm font-medium">{m('search')}<input className={fieldClass} name="q" placeholder={m('searchPlaceholder')} maxLength={120} defaultValue={params.get('q') ?? ''} type="search" /></label>
      <label className="text-sm font-medium">{m('category')}<select className={fieldClass} name="category" defaultValue={params.get('category') ?? ''}><option value="">{m('all')}</option>{medicineCategories.map(category => <option key={category} value={category}>{m(category)}</option>)}</select></label>
      <label className="text-sm font-medium">{m('classification')}<select className={fieldClass} name="prescriptionClassification" defaultValue={params.get('prescriptionClassification') ?? ''}><option value="">{m('all')}</option><option value="otc">{m('otc')}</option><option value="prescription_only">{m('prescription_only')}</option></select></label>
      <label className="text-sm font-medium">{m('stock')}<select className={fieldClass} name="inStock" defaultValue={params.get('inStock') ?? ''}><option value="">{m('all')}</option><option value="true">{m('inStock')}</option><option value="false">{m('outOfStock')}</option></select></label>
      <button className="min-h-11 self-end rounded-lg bg-[#173960] px-4 py-2 font-semibold text-white focus-visible:ring-2 focus-visible:ring-emerald-700">{m('searchButton')}</button>
    </form>
    <nav className="medicine-categories" aria-label={m('browseCategories')}>{medicineCategories.map(category=><button key={category} type="button" aria-pressed={params.get('category')===category} onClick={()=>filter('category',params.get('category')===category?'':category)}>{m(category)}</button>)}</nav>
    {applied.length>0&&<div className="medicine-applied" aria-label={m('appliedFilters')}>{applied.map(key=><button key={key} onClick={()=>filter(key,'')} aria-label={m('removeFilter',{filter:filterLabel(key)})}>{filterLabel(key)} <span aria-hidden="true">×</span></button>)}<button className="medicine-reset" onClick={()=>setParams({})}>{m('resetFilters')}</button></div>}
    <MarketplaceMessage state={state} />
    {state.data && <><p className="mb-4 text-sm text-slate-600" role="status">{m('results', { count: state.data.total })}</p>
      <p className="marketplace-muted mb-5">{m('catalogHint')}</p>
      {!state.data.items.length && <section className="marketplace-empty"><h2>{m('empty')}</h2><p>{m('emptyHint')}</p><button className="marketplace-primary" onClick={()=>setParams({})}>{m('resetFilters')}</button></section>}
      <div className="medicine-grid">{state.data.items.map(product => <article key={product.id} className="medicine-card">
        <MedicineImage product={product} /><span className="mt-4 inline-block rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-900">{m(product.prescriptionClassification)}</span>
        <h2 className="mt-2 text-xl font-semibold text-[#173960]"><Link className="rounded hover:underline focus-visible:ring-2" to={`/medicines/${product.id}`}>{medicineName(product)}</Link></h2>
        <p className="mt-1 text-sm text-slate-600">{product.manufacturer} · {product.strength}</p>
        <p className="medicine-price">₹{product.price} <span>/ {m(product.sellingUnit)}</span></p><p className={product.stockQuantity > 0 ? 'medicine-stock' : 'medicine-stock medicine-stock-empty'}>{m(product.stockQuantity > 0 ? 'inStock' : 'outOfStock')}</p>
        <Link className="mt-3 inline-block rounded text-sm font-semibold text-[#174E43] underline focus-visible:ring-2" to={`/medicines/${product.id}`}>{m('details')}</Link>
        <PurchaseControls product={product} compact />
      </article>)}</div>
      <nav aria-label={m('pagination')} className="my-8 flex justify-center gap-4"><button disabled={offset === 0} onClick={() => page(Math.max(0, offset-12))} className="min-h-11 rounded-lg border px-5 focus-visible:ring-2 disabled:opacity-40">{m('previous')}</button><button disabled={offset+12 >= state.data.total} onClick={() => page(offset+12)} className="min-h-11 rounded-lg border px-5 focus-visible:ring-2 disabled:opacity-40">{m('next')}</button></nav>
    </>}
  </MarketplaceFrame>
}
