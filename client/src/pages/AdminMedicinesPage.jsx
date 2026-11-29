import { useCallback, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { listAdminMedicines } from '../lib/api.js'
import { useAuth } from '../hooks/useAuth.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'
import { MarketplaceFrame, MarketplaceMessage, MedicineImage } from '../components/MarketplaceUI.jsx'
import { AdminMedicineForm } from '../components/AdminMedicineForm.jsx'
import { medicineCategories } from '../i18n/marketplace-messages.js'

const fieldClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 focus-visible:ring-2 focus-visible:ring-emerald-700'
function Inventory() {
  const { m, medicineName } = useMarketplace()
  const [params, setParams] = useSearchParams()
  const [selection, setSelection] = useState(null)
  const [success, setSuccess] = useState(null)
  const parsedOffset = Number(params.get('offset') ?? 0)
  const offset = Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 ? parsedOffset : 0
  const filters = { limit: 12, offset }
  const q = params.get('q')?.trim()
  if (q && q.length <= 120) filters.q = q
  if (medicineCategories.includes(params.get('category'))) filters.category = params.get('category')
  if (['otc', 'prescription_only'].includes(params.get('prescriptionClassification'))) filters.prescriptionClassification = params.get('prescriptionClassification')
  for (const key of ['isActive', 'inStock']) if (['true', 'false'].includes(params.get(key))) filters[key] = params.get(key)
  const serialized = JSON.stringify(filters)
  const loader = useCallback(signal => listAdminMedicines(JSON.parse(serialized), signal), [serialized])
  const state = useMarketplaceResource(loader)
  function search(event) {
    event.preventDefault()
    const next = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) if (String(value).trim()) next.set(key, String(value).trim())
    setParams(next)
  }
  function page(nextOffset) { const next = new URLSearchParams(params); next.set('offset', String(nextOffset)); setParams(next) }
  return <MarketplaceFrame>
    <nav className="mb-5 flex flex-wrap gap-4" aria-label={m('inventory')}><Link className="underline" to="/admin/doctor-verifications">{m('verificationNavigation')}</Link><Link className="underline" to="/medicines">{m('medicines')}</Link></nav>
    <div className="flex flex-wrap items-center justify-between gap-4"><h1 className="text-3xl font-semibold text-[#173960]">{m('adminMedicines')}</h1><button className="min-h-11 rounded-lg bg-[#174E43] px-4 py-2 text-white disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-700" disabled={Boolean(selection)} onClick={() => { setSuccess(''); setSelection({ medicine: null }) }}>{m('addProduct')}</button></div>
    {success && <p role="status" className="my-4 text-emerald-900">{m('productSaved', { name: medicineName(success) })}</p>}
    {selection && <AdminMedicineForm key={selection.medicine?.id ?? 'new'} medicine={selection.medicine} onClose={() => { setSelection(null); state.retry() }} onSaved={medicine => { setSuccess(medicine); setSelection(null); state.retry() }} />}
    <form aria-label={m('medicineList')} key={params.toString()} onSubmit={search} className="my-6 grid gap-4 rounded-xl border bg-white p-5 sm:grid-cols-2 lg:grid-cols-3">
      <label>{m('search')}<input name="q" className={fieldClass} type="search" maxLength={120} defaultValue={filters.q ?? ''} /></label>
      <label>{m('category')}<select name="category" className={fieldClass} defaultValue={filters.category ?? ''}><option value="">{m('all')}</option>{medicineCategories.map(value => <option key={value} value={value}>{m(value)}</option>)}</select></label>
      <label>{m('classification')}<select name="prescriptionClassification" className={fieldClass} defaultValue={filters.prescriptionClassification ?? ''}><option value="">{m('all')}</option>{['otc', 'prescription_only'].map(value => <option key={value} value={value}>{m(value)}</option>)}</select></label>
      <label>{m('activation')}<select name="isActive" className={fieldClass} defaultValue={filters.isActive ?? ''}><option value="">{m('all')}</option><option value="true">{m('active')}</option><option value="false">{m('inactive')}</option></select></label>
      <label>{m('stock')}<select name="inStock" className={fieldClass} defaultValue={filters.inStock ?? ''}><option value="">{m('all')}</option><option value="true">{m('inStock')}</option><option value="false">{m('outOfStock')}</option></select></label>
      <button className="min-h-11 self-end rounded-lg bg-[#173960] px-4 py-2 text-white focus-visible:ring-2 focus-visible:ring-emerald-700">{m('searchButton')}</button>
    </form>
    <MarketplaceMessage state={state} />
    {state.data && <><p role="status">{m('results', { count: state.data.total })}</p>{!state.data.items.length && <p className="my-5 rounded-xl bg-white p-8">{m('empty')}</p>}
      <div className="my-5 grid gap-5 lg:grid-cols-2">{state.data.items.map(medicine => <article className="inventory-card rounded-xl border bg-white p-5" key={medicine.id}>
        <div className="grid gap-4 sm:grid-cols-[120px_1fr]"><MedicineImage product={medicine} /><div><h2 className="text-xl font-semibold">{medicineName(medicine)}</h2><p>{medicine.manufacturer} · {medicine.strength}</p><p>{m(medicine.isActive ? 'active' : 'inactive')} · {m(medicine.isReferenced ? 'referenced' : 'unreferenced')}</p></div></div>
        <dl className="my-4 grid gap-3 sm:grid-cols-2">{[['dosageForm', m(medicine.dosageForm)], ['category', m(medicine.category)], ['sellingUnit', m(medicine.sellingUnit)], ['classification', m(medicine.prescriptionClassification)], ['price', `₹${medicine.price}`], ['inventoryStock', medicine.stockQuantity]].map(([key, value]) => <div key={key}><dt className="text-sm text-slate-600">{m(key)}</dt><dd>{value}</dd></div>)}</dl>
        <button className="min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-700" disabled={Boolean(selection)} onClick={() => { setSuccess(''); setSelection({ medicine }) }}>{m('editNamedMedicine', { name: medicineName(medicine) })}</button>
      </article>)}</div>
      <nav className="flex gap-4" aria-label={m('medicinePagination')}><button className="min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40" disabled={!offset} onClick={() => page(Math.max(0, offset - 12))}>{m('previous')}</button><button className="min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40" disabled={offset + 12 >= state.data.total} onClick={() => page(offset + 12)}>{m('next')}</button></nav>
    </>}
  </MarketplaceFrame>
}

export function AdminMedicinesPage() {
  const { currentUser, status } = useAuth()
  if (status !== 'authenticated' || currentUser?.role !== 'admin') return null
  return <Inventory key={String(currentUser.id)} />
}
