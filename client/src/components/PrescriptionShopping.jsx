import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { getMedicine, getMedicineEligibility } from '../lib/api.js'
import { groupPrescriptionMedicines, prescriptionCartAllowance } from '../lib/prescription-cart.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'
import { serverEvaluationClock } from '../lib/server-time.js'

function Shopping({ consultation, appointmentId }) {
  const { m, medicineName, locale } = useMarketplace()
  const cart = useMarketplaceCart()
  const groups = useMemo(() => groupPrescriptionMedicines(consultation.prescriptionItems), [consultation.prescriptionItems])
  const serialized = JSON.stringify(groups.map(group => group.medicineId))
  const loader = useCallback(async signal => {
    const ids = JSON.parse(serialized)
    if (!ids.length) return null
    const [scoped, aggregate, products] = await Promise.all([
      getMedicineEligibility(ids, { appointmentId, signal }),
      getMedicineEligibility(ids, { signal }),
      Promise.all(ids.map(id => getMedicine(id, signal).then(value => value.medicine).catch(error => { if (error.status === 404) return null; throw error }))),
    ])
    const clocks=[serverEvaluationClock(scoped.evaluatedAt),serverEvaluationClock(aggregate.evaluatedAt)]
    if(clocks.some(clock=>!clock))throw new Error('Invalid eligibility evaluation time')
    return { scoped, aggregate, products, now:()=>Math.max(...clocks.map(clock=>clock())) }
  }, [serialized, appointmentId])
  const state = useMarketplaceResource(loader)
  const [quantities, setQuantities] = useState({})
  const [feedback, setFeedback] = useState(null)
  const [, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick(value=>value+1), 30000)
    return () => window.clearInterval(timer)
  }, [])
  if (!groups.length) return <p>{m('manualPrescription')}</p>
  const expiresAt = new Date(Date.parse(consultation.finishedAt) + 720 * 60 * 60 * 1000)
  const now=state.data?.now()
  const expired = now!==undefined && !(expiresAt.getTime() > now)
  const expiry = Number.isFinite(expiresAt.getTime()) ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(expiresAt) : '—'
  function details(group, items = cart.items, evaluatedAt = now) {
    const product = state.data?.products.find(value => value?.id === group.medicineId)
    const scoped = state.data?.scoped.items.find(value => value.medicineId === group.medicineId)
    const aggregate = state.data?.aggregate.items.find(value => value.medicineId === group.medicineId)
    return { product, ...prescriptionCartAllowance(group, product, scoped, aggregate, items, evaluatedAt) }
  }
  async function add(selected, bulk = false) {
    if (!state.data || state.loading || state.error) return
    let count = 0
    const skipped = []
    for (const group of selected) {
      const allowance = details(group, cart.snapshot(), state.data.now())
      const name = allowance.product ? medicineName(allowance.product) : group.items[0].medicineName
      const quantity = bulk ? allowance.addable : Number(quantities[group.medicineId] ?? 1)
      if (!allowance.addable || !Number.isInteger(quantity) || quantity < 1 || quantity > allowance.addable) {
        skipped.push({ name, code: allowance.reason ?? 'invalidQuantity' })
        continue
      }
      const result = await cart.add(group.medicineId, quantity, allowance.maximum)
      if (result.ok) count += quantity
      else skipped.push({ name, code: result.code })
    }
    setFeedback({ count, skipped })
  }
  return <section className="patient-record-section space-y-4" aria-label={m('prescriptionShop')}>
    <h3>{m('prescriptionShop')}</h3><p className="rounded border border-amber-200 bg-amber-50 p-3 text-sm">{m('disclaimer')}</p>
    <p>{m('expires', { date: expiry })}</p>{expired && <p role="status">{m('prescriptionExpired')}</p>}
    {state.loading && <p role="status">{m('eligibilityLoading')}</p>}
    {state.error && <div role="alert"><p>{m('eligibilityError')}</p><button type="button" onClick={state.retry}>{m('retry')}</button></div>}
    {state.data && <><button type="button" className="rounded bg-[#174E43] px-4 py-3 text-white" onClick={() => add(groups, true)}>{m('addAllEligible')}</button>
      <div className="grid gap-4 md:grid-cols-2">{groups.map(group => {
        const allowance = details(group)
        const quantity = quantities[group.medicineId] ?? '1'
        const invalid = !Number.isInteger(Number(quantity)) || Number(quantity) < 1 || Number(quantity) > allowance.addable
        return <article key={group.medicineId} className="space-y-3 rounded-xl border bg-white p-4">
          <h4>{allowance.product ? medicineName(allowance.product) : group.items[0].medicineName}</h4>
          {allowance.product && <><p>{allowance.product.strength} · {allowance.product.manufacturer} · {m(allowance.product.dosageForm)}</p><p>{m('sellingUnit')}: {m(allowance.product.sellingUnit)} · {m(allowance.product.prescriptionClassification)}</p></>}
          {allowance.product?.isActive && <p>{m('stock')}: {allowance.product.stockQuantity}</p>}
          <p>{m('prescribedUnits', { count: group.authorizedQuantity })}</p>
          <ul>{group.items.map(item => <li key={item.id}>{item.medicineName} — {m('prescribedUnits', { count: item.authorizedQuantity })}</li>)}</ul>
          {allowance.product?.prescriptionClassification === 'prescription_only' && <><p>{m('scopedRemaining', { count: allowance.scopedRemaining })}</p><p>{m('aggregateRemaining', { count: allowance.aggregateRemaining })}</p></>}
          <p>{m('alreadyInCart', { count: allowance.existing })}</p>
          {allowance.reason && <p role="status">{m(allowance.reason)}</p>}
          <label>{m('quantity')}<input className="ml-3 w-24 rounded border p-2" type="number" min="1" max={Math.max(1, allowance.addable)} step="1" value={quantity} onChange={event => setQuantities(current => ({ ...current, [group.medicineId]: event.target.value }))} /></label>
          <button type="button" className="rounded border px-4 py-2 disabled:opacity-40" disabled={invalid || !allowance.addable} onClick={() => add([group])}>{m('add')}</button>
        </article>
      })}</div></>}
    {feedback && <div role="status"><p>{m(feedback.count ? 'bulkAdded' : 'noEligible', { count: feedback.count })}</p>{feedback.skipped.map((item, index) => <p key={index}>{m('skippedMedicine', { name: item.name, reason: m(item.code) })}</p>)}</div>}
    {!cart.storageAvailable && <p role="alert">{m('storageWarning')}</p>}
    <Link className="inline-block underline" to="/cart">{m('cart')}</Link>
  </section>
}

export function PrescriptionShopping({ consultation, appointmentId }) {
  const { currentUser, status } = useAuth()
  if (status !== 'authenticated' || currentUser?.role !== 'patient' || !consultation.finishedAt || consultation.editable || !isMarketplaceId(String(appointmentId))) return null
  return <Shopping key={`${currentUser.id}:${appointmentId}`} consultation={consultation} appointmentId={String(appointmentId)} />
}
