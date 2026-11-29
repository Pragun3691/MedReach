import { useEffect, useRef, useState } from 'react'
import { createAdminMedicine, findAdminMedicine, updateAdminMedicine } from '../lib/api.js'
import { medicineChanges, medicineEditableFields, medicineForm, medicineIdentityFields, medicineSelectFields, medicineTextFields, validateMedicineForm } from '../lib/admin-medicine.js'
import { useMarketplace } from '../hooks/useMarketplace.js'

const errorCodes = ['MEDICINE_IDENTITY_CONFLICT', 'MEDICINE_IN_USE', 'MEDICINE_UPDATE_CONFLICT', 'MEDICINE_NOT_FOUND', 'VALIDATION_ERROR', 'CSRF_INVALID']
const fieldClass = 'mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:bg-slate-100 focus-visible:ring-2 focus-visible:ring-emerald-700'
const buttonClass = 'min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-emerald-700'
const labels = Object.fromEntries([...medicineTextFields, ...medicineSelectFields].map(field => [field.key, field.label]))

export function AdminMedicineForm({ medicine, onSaved, onClose }) {
  const { m, medicineName } = useMarketplace()
  const [base, setBase] = useState(medicine)
  const [form, setForm] = useState(() => medicineForm(medicine))
  const [errors, setErrors] = useState({})
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [conflict, setConflict] = useState(false)
  const [latest, setLatest] = useState(null)
  const [latestError, setLatestError] = useState('')
  const [reviewed, setReviewed] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const busy = useRef(false), active = useRef(true), controller = useRef(null), formRef = useRef(null)
  useEffect(() => {
    active.current = true
    formRef.current?.querySelector('h2')?.focus()
    return () => { active.current = false; controller.current?.abort() }
  }, [])
  const locked = Boolean(base?.isReferenced || latest?.isReferenced)
  const dirty = JSON.stringify(form) !== JSON.stringify(medicineForm(base))
  const editedFields = base ? new Set(Object.keys(medicineChanges(base, validateMedicineForm(form).payload))) : new Set()
  function change(key, value) { setForm(current => ({ ...current, [key]: value })); setReviewed(false); setErrors(current => ({ ...current, [key]: undefined })) }
  async function fetchLatest(signal) {
    setLatest(null); setReviewed(false); setLatestError('')
    try {
      const value = await findAdminMedicine(base.id, signal)
      if (active.current) setLatest(value)
    } catch (cause) {
      if (active.current && cause.name !== 'AbortError') setLatestError(cause.status === 404 ? 'MEDICINE_NOT_FOUND' : 'refreshMedicineError')
    }
  }
  async function reloadLatest() {
    if (busy.current) return
    busy.current = true; setPending(true); controller.current = new AbortController()
    try { await fetchLatest(controller.current.signal) }
    finally { busy.current = false; if (active.current) setPending(false) }
  }
  async function save(retry = false) {
    if (busy.current || uncertain || (conflict && (!retry || !latest || !reviewed))) return
    const validation = validateMedicineForm(form)
    setErrors(validation.errors); setError('')
    const invalidField = Object.keys(validation.errors)[0]
    if (invalidField) { formRef.current?.elements.namedItem(invalidField)?.focus(); return }
    const changes = base ? medicineChanges(base, validation.payload) : validation.payload
    if (!Object.keys(changes).length) { setError('noMedicineChanges'); return }
    const current = retry ? latest : base
    if (current?.isReferenced && medicineIdentityFields.some(key => changes[key] !== undefined && changes[key] !== current[key])) {
      setError('MEDICINE_IN_USE'); return
    }
    busy.current = true; setPending(true); controller.current = new AbortController()
    try {
      const result = base
        ? await updateAdminMedicine(base.id, { ...changes, expectedUpdatedAt: current.updatedAt }, controller.current.signal)
        : await createAdminMedicine(validation.payload, controller.current.signal)
      if (active.current) onSaved(result.medicine)
    } catch (cause) {
      if (!active.current || cause.name === 'AbortError') return
      setError(errorCodes.includes(cause.code) ? cause.code : 'error')
      if (base && ['MEDICINE_UPDATE_CONFLICT', 'MEDICINE_IN_USE'].includes(cause.code)) {
        setConflict(true)
        await fetchLatest(controller.current.signal)
      } else if (!base && (!cause.status || cause.status >= 500)) setUncertain(true)
    } finally { busy.current = false; if (active.current) setPending(false) }
  }
  function label(key) { return m(labels[key] ?? ({ stockQuantity: 'inventoryStock', isActive: 'activation' }[key] ?? key)) }
  function display(key, value) {
    if (key === 'isActive') return m(value ? 'active' : 'inactive')
    if (medicineSelectFields.some(field => field.key === key)) return m(value)
    return value ?? '—'
  }
  return <form ref={formRef} noValidate onSubmit={event => { event.preventDefault(); void save() }} aria-label={m(base ? 'editProduct' : 'addProduct')} aria-busy={pending} className="my-6 space-y-5 rounded-2xl border bg-white p-5 sm:p-7">
    <h2 className="text-2xl font-semibold" tabIndex="-1">{m(base ? 'editProduct' : 'addProduct')}{base ? `: ${medicineName(base)}` : ''}</h2>
    {locked && <p className="rounded border border-amber-200 bg-amber-50 p-3">{m('identityProtection')}</p>}
    <div className="grid gap-4 sm:grid-cols-2">
      {medicineTextFields.map(field => <label key={field.key} className={field.multiline ? 'sm:col-span-2' : ''}>{m(field.label)}
        {field.multiline ? <textarea className={fieldClass} name={field.key} value={form[field.key]} maxLength={field.max} disabled={pending} aria-invalid={Boolean(errors[field.key])} aria-describedby={`medicine-${field.key}-help`} onChange={event => change(field.key, event.target.value)} />
          : <input className={fieldClass} name={field.key} value={form[field.key]} required={field.required} maxLength={field.max} disabled={pending || (locked && medicineIdentityFields.includes(field.key))} aria-invalid={Boolean(errors[field.key])} aria-describedby={`medicine-${field.key}-help`} onChange={event => change(field.key, event.target.value)} />}
        <small id={`medicine-${field.key}-help`}>{errors[field.key] ? m(errors[field.key]) : m('characterLimit', { count: field.max })}</small>
      </label>)}
      {medicineSelectFields.map(field => <label key={field.key}>{m(field.label)}<select className={fieldClass} name={field.key} value={form[field.key]} disabled={pending || (locked && medicineIdentityFields.includes(field.key))} aria-invalid={Boolean(errors[field.key])} onChange={event => change(field.key, event.target.value)}>{field.values.map(value => <option key={value} value={value}>{m(value)}</option>)}</select>{errors[field.key] && <small role="alert">{m(errors[field.key])}</small>}</label>)}
      <label>{m('price')}<input className={fieldClass} name="price" inputMode="decimal" value={form.price} required disabled={pending} aria-invalid={Boolean(errors.price)} aria-describedby="medicine-price-error" onChange={event => change('price', event.target.value)} /><small id="medicine-price-error">{errors.price && m(errors.price)}</small></label>
      <label>{m('inventoryStock')}<input className={fieldClass} name="stockQuantity" inputMode="numeric" value={form.stockQuantity} required disabled={pending} aria-invalid={Boolean(errors.stockQuantity)} aria-describedby="medicine-stock-error" onChange={event => change('stockQuantity', event.target.value)} /><small id="medicine-stock-error">{errors.stockQuantity && m(errors.stockQuantity)}</small></label>
      <label className="sm:col-span-2">{m('imagePath')}<input className={fieldClass} name="imagePath" maxLength={255} value={form.imagePath} disabled={pending} aria-invalid={Boolean(errors.imagePath)} aria-describedby="medicine-image-help" onChange={event => change('imagePath', event.target.value)} /><small id="medicine-image-help">{m(errors.imagePath ?? 'imageHelp')}</small></label>
      <label className="flex min-h-11 items-center gap-3"><input name="isActive" type="checkbox" checked={form.isActive} disabled={pending} onChange={event => change('isActive', event.target.checked)} />{m('active')}</label>
    </div>
    {error && <p role="alert" className="text-red-800">{m(error)}</p>}
    {uncertain && <p role="alert">{m('createMedicineUncertain')}</p>}
    {conflict && <section className="space-y-4 rounded-xl border border-amber-300 bg-amber-50 p-4" aria-label={m('conflictReview')}>
      <h3 className="font-semibold">{m('conflictReview')}</h3><p>{m('preserveLatest')}</p>
      {pending && <p role="status">{m('loading')}</p>}
      {latestError && <p role="alert">{m(latestError)}</p>}
      {latest && <><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th scope="col">{m('fieldLabel')}</th><th scope="col">{m('latestMedicine')}</th><th scope="col">{m('draftMedicine')}</th><th scope="col">{m('retryEffect')}</th></tr></thead><tbody>{medicineEditableFields.map(key => <tr key={key}><th scope="row" className="p-2">{label(key)}</th><td className="max-w-sm break-words p-2">{display(key, latest[key])}</td><td className="max-w-sm break-words p-2">{display(key, form[key])}</td><td className="p-2">{m(editedFields.has(key) ? 'submitEditedValue' : 'keepServerValue')}</td></tr>)}</tbody></table></div>
        <label className="flex items-start gap-3"><input type="checkbox" checked={reviewed} disabled={pending} onChange={event => setReviewed(event.target.checked)} />{m('reviewChanges')}</label>
        <div className="flex flex-wrap gap-3"><button type="button" className={buttonClass} disabled={pending || !reviewed} onClick={() => save(true)}>{m('retryMedicine')}</button>
          {locked && <button type="button" className={buttonClass} disabled={pending} onClick={() => { setForm(current => ({ ...current, ...Object.fromEntries(medicineIdentityFields.map(key => [key, latest[key]])) })); setReviewed(false) }}>{m('keepLatestIdentity')}</button>}
          <button type="button" className={buttonClass} disabled={pending} onClick={() => { if (!dirty || window.confirm(m('discardMedicine'))) { setBase(latest); setForm(medicineForm(latest)); setConflict(false); setLatest(null); setReviewed(false); setError(''); setErrors({}) } }}>{m('replaceDraft')}</button></div>
      </>}
      <button type="button" className={buttonClass} disabled={pending} onClick={reloadLatest}>{m('refreshMedicine')}</button>
    </section>}
    <div className="flex flex-wrap gap-3"><button type="submit" className={`${buttonClass} bg-[#174E43] text-white`} disabled={pending || conflict || uncertain}>{m(pending ? 'savingProduct' : 'saveProduct')}</button><button type="button" className={buttonClass} disabled={pending} onClick={() => { if (!dirty || window.confirm(m('discardMedicine'))) onClose() }}>{m('closeEditor')}</button></div>
  </form>
}
