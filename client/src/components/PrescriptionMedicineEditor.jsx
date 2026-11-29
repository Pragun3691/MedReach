import { useCallback, useState } from 'react'
import { getMedicine, listMedicines } from '../lib/api.js'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { useMarketplaceResource } from '../hooks/useMarketplaceResource.js'

function CatalogPicker({ item, onChange, disabled }) {
  const { m, medicineName } = useMarketplace()
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState({ q: '', offset: 0 })
  const loader = useCallback(signal => listMedicines({ ...query, limit: 10 }, signal), [query])
  const state = useMarketplaceResource(loader)
  const selectedLoader = useCallback(signal => item.medicineId ? getMedicine(item.medicineId, signal) : Promise.resolve(null), [item.medicineId])
  const selected = useMarketplaceResource(selectedLoader)
  const products = state.data?.items.filter(product => product.isActive) ?? []
  return <div className="col-span-full space-y-3 rounded-lg border bg-slate-50 p-3">
    <form onSubmit={event => { event.preventDefault(); if (!disabled) setQuery({ q: search.trim(), offset: 0 }) }}>
    <label>{m('catalogSearch')}<input type="search" maxLength={120} value={search} disabled={disabled} onChange={event => setSearch(event.target.value)} /></label>
    <button type="submit" disabled={disabled}>{m('searchButton')}</button>
    </form>
    {state.loading && <p role="status">{m('loading')}</p>}
    {state.error && <div role="alert">{m('error')} <button type="button" onClick={state.retry}>{m('retry')}</button></div>}
    {state.data && !products.length && <p role="status">{m('empty')}</p>}
    <ul className="space-y-2">{products.map(product => <li key={product.id} className="rounded border bg-white p-3">
      <p>{medicineName(product)} · {product.strength} · {product.manufacturer} · {m(product.dosageForm)}</p>
      <p>{m('sellingUnit')}: {m(product.sellingUnit)} · {m(product.prescriptionClassification)}</p>
      <button type="button" disabled={disabled} onClick={() => onChange({ ...item, medicineId: product.id, medicineName: product.name, authorizedQuantity: item.authorizedQuantity ?? 1 })}>{m('catalogSelect', { name: medicineName(product) })}</button>
    </li>)}</ul>
    {state.data && <div className="flex gap-3">
      <button type="button" disabled={disabled || !query.offset} onClick={() => setQuery(current => ({ ...current, offset: Math.max(0, current.offset - 10) }))}>{m('previous')}</button>
      <button type="button" disabled={disabled || query.offset + 10 >= state.data.total} onClick={() => setQuery(current => ({ ...current, offset: current.offset + 10 }))}>{m('next')}</button>
    </div>}
    {item.medicineId && <div><p>{m('selectedMedicine')}: {item.medicineName}</p><p>{m('catalogLinked', { id: item.medicineId })}</p>
      {selected.data?.medicine && <><p>{selected.data.medicine.strength} · {selected.data.medicine.manufacturer} · {m(selected.data.medicine.dosageForm)}</p><p>{m('sellingUnit')}: {m(selected.data.medicine.sellingUnit)} · {m(selected.data.medicine.prescriptionClassification)}</p></>}
      {selected.loading && <p role="status">{m('loading')}</p>}
      {(selected.error?.status === 404 || selected.data?.medicine?.isActive === false) && <p role="alert">{m('linkedUnavailable')}</p>}
      {selected.error && selected.error.status !== 404 && <p role="alert">{m('error')} <button type="button" onClick={selected.retry}>{m('retry')}</button></p>}
    </div>}
  </div>
}

export function PrescriptionMedicineEditor({ item, editable, pending, onChange }) {
  const { m } = useMarketplace()
  const catalog = item.entryMode === 'catalog'
  return <>
    {editable && <label>{m('entryMode')}<select value={catalog ? 'catalog' : 'manual'} disabled={Boolean(pending)} onChange={event => onChange({ ...item, entryMode: event.target.value, medicineId: null, authorizedQuantity: null })}>
      <option value="manual">{m('manualMode')}</option><option value="catalog">{m('catalogMode')}</option>
    </select></label>}
    {editable && catalog && <CatalogPicker item={item} onChange={onChange} disabled={Boolean(pending)} />}
    {['medicineName', 'dosage', 'frequency', 'duration', 'instructions'].map(field => <label key={field}>{m(field)}<input disabled={!editable || Boolean(pending) || (catalog && field === 'medicineName')} maxLength={field === 'instructions' ? 1000 : field === 'medicineName' ? 200 : 120} onChange={event => onChange({ ...item, [field]: event.target.value })} required={field !== 'instructions'} value={item[field]} /></label>)}
    {catalog && <label>{m('authorizedQuantity')}<input type="number" min="1" max="1000" step="1" required disabled={!editable || Boolean(pending)} value={item.authorizedQuantity ?? ''} onChange={event => onChange({ ...item, authorizedQuantity: event.target.value === '' ? null : Number(event.target.value) })} /><small>{m('authorizedHelp')}</small></label>}
    {!editable && catalog && <p>{m('catalogLinked', { id: item.medicineId })}</p>}
  </>
}
