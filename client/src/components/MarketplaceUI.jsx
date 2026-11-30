import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicHeader } from './PublicHeader.jsx'
import { PublicFooter } from './PublicFooter.jsx'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { getMedicineEligibility } from '../lib/api.js'
import { MarketplaceNavigation } from './MarketplaceNavigation.jsx'
import '../marketplace.css'
import { isMedicineImagePath, medicineImageSource } from '../lib/medicine-image.js'

export function MarketplaceFrame({ children }) {
  const { m } = useMarketplace()
  return <div className="marketplace-frame min-h-screen bg-[#F8F6F1] text-slate-800"><PublicHeader editorial />
    <main className="marketplace-main mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10">
      <MarketplaceNavigation workspace />
      <details className="marketplace-disclaimer"><summary><span aria-hidden="true">✚</span> {m('demoNotice')}</summary><p>{m('disclaimer')}</p></details>
      {children}
    </main><PublicFooter /></div>
}
export function MedicineImage({ product, large = false }) {
  const { m, medicineName } = useMarketplace()
  const [failedPath, setFailedPath] = useState(null)
  const path = product.imagePath
  const safe = isMedicineImagePath(path)
  return <div className={`medicine-image grid place-items-center overflow-hidden rounded-xl bg-[#E4EFE9] ${large ? 'medicine-image-large h-72 sm:h-96' : 'h-40'}`}>
    {safe && failedPath !== path ? <img className="h-full w-full object-contain" src={medicineImageSource(path)} alt={m('image', { name: medicineName(product) })} loading={large ? 'eager' : 'lazy'} decoding="async" onError={() => setFailedPath(path)} />
      : <div className="text-center text-emerald-900" role="img" aria-label={m('fallback')}><svg aria-hidden="true" className="mx-auto h-14 w-14" viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="2"><rect x="10" y="7" width="28" height="34" rx="7"/><path d="M16 7V3h16v4M24 17v14M17 24h14"/></svg><span className="sr-only">{m('fallback')}</span></div>}
  </div>
}
export function MarketplaceMessage({ state }) {
  const { m } = useMarketplace()
  if (state.loading) return <div role="status" className="marketplace-loading"><span className="sr-only">{m('loading')}</span><div className="medicine-grid" aria-hidden="true">{Array.from({length:4},(_,index)=><div key={index} className="marketplace-skeleton"><div/><p/><p/></div>)}</div></div>
  if (state.error) return <div role="alert" className="rounded-xl border border-red-200 bg-white p-6"><p>{m('error')}</p><button className="mt-3 rounded-lg border px-4 py-2 focus-visible:ring-2" onClick={state.retry}>{m('retry')}</button></div>
  return null
}
export function MarketplaceEmpty({ title, hint }) {
  const { m } = useMarketplace()
  return <section className="marketplace-empty" role="status"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M12 15h24l3 27H9l3-27Z"/><path d="M18 16V11a6 6 0 0 1 12 0v5M19 29h10M24 24v10"/></svg><h2>{m(title)}</h2><p>{m(hint)}</p><Link className="marketplace-primary" to="/medicines">{m('browseMedicines')}</Link></section>
}
export function PurchaseControls({ product, compact = false }) {
  const { currentUser } = useAuth()
  const { m, locale } = useMarketplace()
  const cart = useMarketplaceCart()
  const patient = currentUser?.role === 'patient'
  const rx = product.prescriptionClassification === 'prescription_only'
  const loader = useCallback(signal => patient && rx ? getMedicineEligibility([product.id], { signal }) : Promise.resolve(null), [patient, rx, product.id])
  const eligibility = useMarketplaceResource(loader)
  const [quantity, setQuantity] = useState('1')
  const [feedback, setFeedback] = useState('')
  if (!patient) return <p className="mt-5 text-sm text-slate-600">{m('patientOnly')}</p>
  const entitlement = eligibility.data?.items?.find(item => item.medicineId === product.id)
  const remaining = rx ? BigInt(entitlement?.remainingQuantity ?? '0') : 1000n
  const stockQuantity = rx ? Math.min(product.stockQuantity, entitlement?.stockQuantity ?? product.stockQuantity) : product.stockQuantity
  const maximum = Math.min(1000, stockQuantity, Number(remaining > 1000n ? 1000n : remaining))
  const existing = cart.items.find(item => item.medicineId === product.id)?.quantity ?? 0
  const available = Math.max(0, maximum - existing)
  const count = Number(quantity)
  const eligible = product.isActive && (!rx || (!eligibility.loading && !eligibility.error && entitlement?.available && remaining > 0n))
  const validQuantity = Number.isInteger(count) && count >= 1 && count <= available
  let explanation = ''
  if (!stockQuantity) explanation = m('outOfStock')
  else if (rx && eligibility.loading) explanation = m('eligibilityLoading')
  else if (rx && eligibility.error) explanation = m('eligibilityError')
  else if (rx && entitlement?.available === false) explanation = m('unavailable')
  else if (rx && !eligible) explanation = m('noEntitlement')
  else if (!available) explanation = m('cartLimit')
  async function add() {
    if (!eligible || !validQuantity) { setFeedback('invalidQuantity'); return }
    const result = await cart.add(product.id, count, maximum)
    setFeedback(result.ok ? 'added' : result.code)
  }
  return <section className={`purchase-controls ${compact ? 'purchase-controls-compact' : ''} mt-5 space-y-3 border-t border-slate-200 pt-4`}>
    {rx && !eligibility.loading && !eligibility.error && <p>{m('remaining', { count: entitlement?.remainingQuantity ?? '0' })}</p>}
    {rx && entitlement?.prescriptions?.map(item => <p key={item.prescriptionItemId} className="text-sm text-slate-600">{m('expires', { date: new Intl.DateTimeFormat(locale, { dateStyle:'medium',timeStyle:'short' }).format(new Date(item.expiresAt)) })}</p>)}
    {explanation && <p id={`purchase-help-${product.id}`} className="text-sm text-slate-600">{explanation}</p>}
    {rx && eligibility.error && <button className="rounded border px-3 py-2" onClick={eligibility.retry}>{m('retry')}</button>}
    <div className="flex flex-wrap items-end gap-3">{!compact && <label className="text-sm font-medium">{m('quantity')}<input aria-describedby={explanation ? `purchase-help-${product.id}` : undefined} className="mt-1 block w-24 rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700" type="number" min="1" max={available || 1} step="1" value={quantity} onChange={event => { setQuantity(event.target.value); setFeedback('') }} /></label>}
      <button disabled={!eligible || !validQuantity} onClick={add} className="min-h-11 rounded-lg bg-[#174E43] px-5 py-2 font-semibold text-white focus-visible:ring-2 focus-visible:ring-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">{m('add')}</button></div>
    {quantity !== '' && !validQuantity && available > 0 && <p className="text-sm text-red-700">{m('invalidQuantity')}</p>}
    <p role="status" className="text-sm text-emerald-900">{feedback ? m(feedback) : ''}</p>
    {!cart.storageAvailable && <p role="alert" className="text-sm text-amber-900">{m('storageWarning')}</p>}
  </section>
}
