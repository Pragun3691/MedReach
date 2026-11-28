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
  const fieldClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700'
  return <MarketplaceFrame>
    <h1 className="text-3xl font-semibold tracking-tight text-[#0F2747]">{m('title')}</h1>
    <form key={params.toString()} onSubmit={search} className="my-7 grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 sm:grid-cols-2 lg:grid-cols-5">
      <label className="text-sm font-medium">{m('search')}<input className={fieldClass} name="q" maxLength={120} defaultValue={params.get('q') ?? ''} type="search" /></label>
      <label className="text-sm font-medium">{m('category')}<select className={fieldClass} name="category" defaultValue={params.get('category') ?? ''}><option value="">{m('all')}</option>{medicineCategories.map(category => <option key={category} value={category}>{m(category)}</option>)}</select></label>
      <label className="text-sm font-medium">{m('classification')}<select className={fieldClass} name="prescriptionClassification" defaultValue={params.get('prescriptionClassification') ?? ''}><option value="">{m('all')}</option><option value="otc">{m('otc')}</option><option value="prescription_only">{m('prescription_only')}</option></select></label>
      <label className="text-sm font-medium">{m('stock')}<select className={fieldClass} name="inStock" defaultValue={params.get('inStock') ?? ''}><option value="">{m('all')}</option><option value="true">{m('inStock')}</option><option value="false">{m('outOfStock')}</option></select></label>
      <button className="min-h-11 self-end rounded-lg bg-[#173960] px-4 py-2 font-semibold text-white focus-visible:ring-2 focus-visible:ring-emerald-700">{m('searchButton')}</button>
    </form>
    <MarketplaceMessage state={state} />
    {state.data && <><p className="mb-4 text-sm text-slate-600" role="status">{m('results', { count: state.data.total })}</p>
      {!state.data.items.length && <p className="rounded-xl bg-white p-10 text-center">{m('empty')}</p>}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{state.data.items.map(product => <article key={product.id} className="rounded-2xl border border-[#D9D1C5] bg-white p-4 shadow-sm">
        <MedicineImage product={product} /><span className="mt-4 inline-block rounded-full bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-900">{m(product.prescriptionClassification)}</span>
        <h2 className="mt-2 text-xl font-semibold text-[#173960]"><Link className="rounded hover:underline focus-visible:ring-2" to={`/medicines/${product.id}`}>{medicineName(product)}</Link></h2>
        <p className="mt-1 text-sm text-slate-600">{product.manufacturer} · {product.strength}</p>
        <p className="mt-3 font-semibold">₹{product.price} / {m(product.sellingUnit)}</p><p className="mt-1 text-sm">{m(product.stockQuantity > 0 ? 'inStock' : 'outOfStock')}</p>
        <Link className="mt-3 inline-block rounded text-sm font-semibold text-[#174E43] underline focus-visible:ring-2" to={`/medicines/${product.id}`}>{m('details')}</Link>
        {product.prescriptionClassification === 'otc' && <PurchaseControls product={product} />}
      </article>)}</div>
      <nav aria-label={m('pagination')} className="my-8 flex justify-center gap-4"><button disabled={offset === 0} onClick={() => page(Math.max(0, offset-12))} className="min-h-11 rounded-lg border px-5 focus-visible:ring-2 disabled:opacity-40">{m('previous')}</button><button disabled={offset+12 >= state.data.total} onClick={() => page(offset+12)} className="min-h-11 rounded-lg border px-5 focus-visible:ring-2 disabled:opacity-40">{m('next')}</button></nav>
    </>}
  </MarketplaceFrame>
}
