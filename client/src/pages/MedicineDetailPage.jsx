import { useCallback } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getMedicine } from '../lib/api.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { MarketplaceFrame, MarketplaceMessage, MedicineImage, PurchaseControls } from '../components/MarketplaceUI.jsx'

export function MedicineDetailPage() {
  const { medicineId } = useParams()
  const { m, medicineName, language } = useMarketplace()
  const loader = useCallback(signal => getMedicine(medicineId, signal), [medicineId])
  const state = useMarketplaceResource(loader)
  const product = state.data?.medicine
  return <MarketplaceFrame>
    <Link className="mb-6 inline-block rounded text-sm font-semibold text-[#174E43] underline focus-visible:ring-2" to="/medicines">{m('back')}</Link>
    {state.error?.status === 404 || state.error?.status === 400 ? <div role="alert"><h1 className="text-3xl font-semibold">{m('unavailable')}</h1><p className="mt-3">{m('notFound')}</p></div> : <MarketplaceMessage state={state} />}
    {product && <article className="medicine-detail grid gap-8 rounded-2xl border border-[#D9D1C5] bg-white p-5 sm:p-8 lg:grid-cols-2">
      <MedicineImage product={product} large />
      <div><span className="rounded-full bg-emerald-50 px-3 py-1 text-sm text-emerald-900">{m(product.prescriptionClassification)}</span>
        <h1 className="mt-4 text-3xl font-semibold tracking-tight text-[#173960]">{medicineName(product)}</h1>
        <dl className="mt-6 grid grid-cols-2 gap-4">{['manufacturer','strength','dosageForm','sellingUnit'].map(field => <div key={field}><dt className="text-sm text-slate-500">{m(field)}</dt><dd className="font-medium">{['dosageForm','sellingUnit'].includes(field) ? m(product[field]) : product[field]}</dd></div>)}</dl>
        <p className="medicine-price mt-6">{m('price')}: ₹{product.price} <span>/ {m(product.sellingUnit)}</span></p><p className="medicine-stock mt-2">{m(product.stockQuantity > 0 ? 'inStock' : 'outOfStock')}</p>
        <h2 className="mt-6 font-semibold">{m('description')}</h2><p className="mt-2 leading-7 text-slate-600">{(language === 'hi' ? product.descriptionHi || product.description : product.description) || m('noDescription')}</p>
        <PurchaseControls key={product.id} product={product} />
      </div>
    </article>}
  </MarketplaceFrame>
}
