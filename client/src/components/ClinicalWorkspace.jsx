import { useEffect, useMemo, useRef, useState } from 'react'
import { PrescriptionMedicineEditor } from './PrescriptionMedicineEditor.jsx'
import { useMarketplace } from '../hooks/useMarketplace.js'
import { isMarketplaceId } from '../lib/marketplace-cart.js'

const emptyMedicine = () => ({ medicineName: '', dosage: '', frequency: '', duration: '', instructions: '', entryMode: 'manual' })

function editableDraft(consultation) {
  return {
    notes: consultation.notes ?? '',
    prescriptionItems: consultation.prescriptionItems.map(item => ({
      medicineName: item.medicineName,
      dosage: item.dosage,
      frequency: item.frequency,
      duration: item.duration,
      instructions: item.instructions ?? '',
      entryMode: item.medicineId ? 'catalog' : 'manual',
      ...(item.medicineId ? { medicineId: item.medicineId, authorizedQuantity: item.authorizedQuantity } : {}),
    })),
    followUp: consultation.followUp ? {
      interval: consultation.followUp.interval,
      unit: consultation.followUp.unit,
    } : null,
  }
}

function targetDate(value) {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
}

function savePayload(draft) {
  return { ...draft, prescriptionItems: draft.prescriptionItems.map(({ entryMode, medicineId, authorizedQuantity, ...item }) => ({
    ...item, ...(entryMode === 'catalog' ? { medicineId, authorizedQuantity } : {}),
  })) }
}

export function ClinicalWorkspace({ consultation, pending, error, onSave, onFinish, sharedDocuments = null, visibleSection = 'all' }) {
  const { m } = useMarketplace()
  const initial = useMemo(() => editableDraft(consultation), [consultation])
  const [draft, setDraft] = useState(initial)
  const [finishOpen, setFinishOpen] = useState(false)
  const dialogRef = useRef(null)
  const pendingRef = useRef(pending)
  useEffect(() => { pendingRef.current = pending }, [pending])
  useEffect(() => {
    if (!finishOpen) return
    const previous = document.activeElement
    const dialog = dialogRef.current
    const focusable = () => [...dialog.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),[tabindex="0"]')]
    ;(focusable()[0] ?? dialog).focus()
    function keydown(event) {
      if (event.key === 'Escape' && !pendingRef.current) { event.preventDefault(); setFinishOpen(false) }
      if (event.key !== 'Tab') return
      const elements = focusable()
      if (!elements.length) { event.preventDefault(); dialog.focus(); return }
      const first = elements[0], last = elements.at(-1)
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); if(previous?.isConnected)previous.focus() }
  }, [finishOpen])
  const [localError, setLocalError] = useState('')
  const dirty = JSON.stringify(savePayload(draft)) !== JSON.stringify(savePayload(initial))
  const editable = consultation.editable

  function updateMedicine(index, value) {
    setDraft(current => ({
      ...current,
      prescriptionItems: current.prescriptionItems.map((item, itemIndex) => itemIndex === index ? value : item),
    }))
  }

  async function save() {
    if (!editable || pending) return false
    setLocalError('')
    if (draft.prescriptionItems.some(item => item.entryMode === 'catalog' && (!isMarketplaceId(item.medicineId) || !Number.isInteger(item.authorizedQuantity) || item.authorizedQuantity < 1 || item.authorizedQuantity > 1000))) {
      setLocalError(m('catalogRequired'))
      return false
    }
    try {
      await onSave(savePayload(draft))
      return true
    } catch (saveError) {
      setLocalError(saveError.message)
      return false
    }
  }

  async function finish() {
    if (!editable || pending) return
    setLocalError('')
    if (dirty && !await save()) return
    try {
      await onFinish()
      setFinishOpen(false)
    } catch (finishError) {
      setLocalError(finishError.message)
    }
  }

  return <section aria-labelledby="clinical-workspace-heading" className="clinical-workspace">
    <header className="clinical-workspace__header"><div><p>Clinical workspace</p><h2 id="clinical-workspace-heading">Consultation record</h2></div>{!editable && <span>Read-only</span>}</header>

    <div className="clinical-workspace__body">
      <section className="clinical-section" hidden={visibleSection === 'prescriptions'}><p className="clinical-section__eyebrow">Consultation notes</p><label htmlFor="consultation-notes">Consultation notes</label>
        <textarea disabled={!editable} id="consultation-notes" maxLength={20000} onChange={event => setDraft(current => ({ ...current, notes: event.target.value }))} placeholder="Document symptoms discussed, observations and care guidance." rows={8} value={draft.notes} />
      </section>

      <section className="clinical-section" hidden={visibleSection === 'notes'}><div className="clinical-section__heading"><div><p className="clinical-section__eyebrow">Prescription</p><h3>{m('medicinesTitle')}</h3></div>{editable && <button disabled={Boolean(pending) || draft.prescriptionItems.length >= 30} onClick={() => setDraft(current => ({ ...current, prescriptionItems: [...current.prescriptionItems, emptyMedicine()] }))} type="button">{m('addMedicine')}</button>}</div>
        {draft.prescriptionItems.length === 0 && <p className="clinical-empty">{m('noMedicines')}</p>}
        <div className="prescription-list">{draft.prescriptionItems.map((item, index) => <fieldset className="prescription-item" key={index}><legend>Medicine {index + 1}</legend>
          <PrescriptionMedicineEditor item={item} editable={editable} pending={pending} onChange={value => updateMedicine(index, value)} />
          {editable && <button disabled={Boolean(pending)} className="prescription-item__remove" onClick={() => setDraft(current => ({ ...current, prescriptionItems: current.prescriptionItems.filter((_, itemIndex) => itemIndex !== index) }))} type="button">{m('removeMedicine')}</button>}
        </fieldset>)}</div>
      </section>

      <section className="clinical-section" hidden={visibleSection === 'prescriptions'}><p className="clinical-section__eyebrow">Follow-up</p><label className="follow-up-toggle"><input checked={Boolean(draft.followUp)} disabled={!editable} onChange={event => setDraft(current => ({ ...current, followUp: event.target.checked ? { interval: 1, unit: 'weeks' } : null }))} type="checkbox" /> Recommend follow-up</label>
        {draft.followUp && <div className="follow-up-fields"><span>Follow up in</span><input aria-label="Follow-up interval" disabled={!editable} max="365" min="1" onChange={event => setDraft(current => ({ ...current, followUp: { ...current.followUp, interval: Number(event.target.value) } }))} type="number" value={draft.followUp.interval} /><select aria-label="Follow-up unit" disabled={!editable} onChange={event => setDraft(current => ({ ...current, followUp: { ...current.followUp, unit: event.target.value } }))} value={draft.followUp.unit}><option value="days">days</option><option value="weeks">weeks</option></select></div>}
        {consultation.followUp?.targetAt && <p className="follow-up-target">Target date: {targetDate(consultation.followUp.targetAt)}</p>}
      </section>
      {sharedDocuments}
    </div>

    {editable && <footer className="clinical-workspace__actions"><span aria-live="polite">{dirty ? 'Unsaved changes' : 'Saved'}</span><div><button className="consultation-secondary-button" disabled={pending || !dirty} onClick={save} type="button">{pending === 'save' ? 'Saving…' : 'Save changes'}</button><button className="consultation-primary-button" disabled={Boolean(pending)} onClick={() => setFinishOpen(true)} type="button">Finish consultation</button></div></footer>}
    {(localError || error) && <p className="consultation-action-error" role="alert">{localError || error}</p>}

    {finishOpen && <div className="consultation-dialog-backdrop" role="presentation"><section ref={dialogRef} tabIndex={-1} aria-labelledby="finish-heading" aria-modal="true" className="consultation-dialog" role="dialog"><p className="consultation-dialog__eyebrow">{m('completeAppointment')}</p><h2 id="finish-heading">{m('finishConsultationQuestion')}</h2><p className="consultation-dialog__intro">{m('finishConsultationWarning')}</p><div className="consultation-dialog__actions"><button className="consultation-secondary-button" disabled={Boolean(pending)} onClick={() => setFinishOpen(false)} type="button">{m('cancelAction')}</button><button className="consultation-primary-button" disabled={Boolean(pending)} onClick={finish} type="button">{m(pending?'pleaseWait':'finishConsultationAction')}</button></div></section></div>}
  </section>
}
