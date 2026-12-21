import { useCallback, useEffect, useRef, useState } from 'react'
import { useLanguage } from '../hooks/useLanguage.js'
import {
  downloadAppointmentDocument,
  listAppointmentDocuments,
  listMyDocuments,
  revokeAppointmentDocument,
  shareAppointmentDocument,
  shareAppointmentDocuments,
} from '../lib/api.js'

function formatDocSize(bytes, locale) {
  if (!bytes) return `${new Intl.NumberFormat(locale).format(0)} KiB`
  if (bytes >= 1024 * 1024) {
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bytes / (1024 * 1024))} MiB`
  }
  const kib = bytes / 1024
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: kib < 10 ? 2 : 1 }).format(kib)} KiB`
}

function docTypeLabel(mimeType) {
  if (mimeType === 'application/pdf') return 'PDF'
  if (mimeType === 'image/jpeg') return 'JPEG'
  if (mimeType === 'image/png') return 'PNG'
  return mimeType
}

function formatDate(value, locale) {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
}

export function AppointmentDocumentsPanel({ appointment, isDoctor, inConsultation = false }) {
  const { locale, t } = useLanguage()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, shared: [], owned: [], error: null })
  const [busyId, setBusyId] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [consent, setConsent] = useState(null)
  const consentCancel = useRef(null)
  const consentTrigger = useRef(null)

  const isEligible = appointment.status === 'booked' && !appointment.consultationFlow?.consultationFinishedAt
  const shouldFetch = !isDoctor || isEligible
  const requestKey = `${appointment.id}:${isDoctor ? 'doctor' : 'patient'}:${isEligible}:${requestVersion}`
  const reload = useCallback(() => setRequestVersion(value => value + 1), [])

  useEffect(() => {
    if (!shouldFetch) return undefined
    const controller = new AbortController()
    const currentKey = requestKey

    let pending = false
    async function load() {
      if (pending) return
      pending = true
      try {
        const [sharedRes, ownedRes] = await Promise.all([
          listAppointmentDocuments(appointment.id, controller.signal),
          isDoctor || !isEligible ? { documents: [] } : listMyDocuments(controller.signal),
        ])
        if (!controller.signal.aborted) {
          setState({ key: currentKey, shared: sharedRes.documents ?? [], owned: ownedRes.documents ?? [], error: null })
        }
      } catch (error) {
        if (!controller.signal.aborted && error.name !== 'AbortError') {
          setState({ key: currentKey, shared: [], owned: [], error })
        }
      } finally {
        pending = false
      }
    }

    load()
    const timer = isDoctor && inConsultation ? window.setInterval(load, 10_000) : null
    return () => {
      controller.abort()
      if (timer !== null) window.clearInterval(timer)
    }
  }, [appointment.id, inConsultation, isDoctor, isEligible, requestKey, shouldFetch])

  const loading = shouldFetch && state.key !== requestKey
  const sharedIds = new Set(state.shared.map(item => item.id))
  const unsharedOwned = state.owned.filter(item => !sharedIds.has(item.id))

  useEffect(() => {
    if (consent) consentCancel.current?.focus()
  }, [consent])

  function requestConsent(event, documents, all = false) {
    consentTrigger.current = event.currentTarget
    setConsent({ all, documents })
  }

  function cancelConsent() {
    setConsent(null)
    consentTrigger.current?.focus()
  }

  async function handleShare() {
    if (busyId !== null || !isEligible || !consent || loading || state.error) return
    const { all, documents: selected } = consent
    setConsent(null)
    setBusyId(all ? 'share:all' : `share:${selected[0].id}`)
    setFeedback(null)
    try {
      const documents = all
        ? (await shareAppointmentDocuments(appointment.id, selected.map(doc => doc.id))).documents
        : [(await shareAppointmentDocument(appointment.id, selected[0].id)).document]
      const updatedIds = new Set(documents.map(doc => doc.id))
      setState(current => ({
        ...current,
        shared: [...documents, ...current.shared.filter(item => !updatedIds.has(item.id))],
      }))
      setFeedback({ type: 'success', key: all ? 'docShare.patientShareAllSuccess' : 'docShare.patientShareSuccess' })
    } catch (error) {
      setFeedback({
        type: 'error',
        ...(error.message ? { rawMessage: error.message } : { key: 'docShare.patientActionError' }),
      })
      if (error.status === 404 || error.status === 409) reload()
    } finally {
      setBusyId(null)
    }
  }

  async function handleRevoke(docId) {
    if (busyId !== null) return
    setBusyId(`revoke:${docId}`)
    setFeedback(null)
    try {
      await revokeAppointmentDocument(appointment.id, docId)
      setState(current => ({
        ...current,
        shared: current.shared.filter(item => item.id !== docId),
      }))
      setFeedback({ type: 'success', key: 'docShare.patientRevokeSuccess' })
    } catch (error) {
      setFeedback({
        type: 'error',
        ...(error.message ? { rawMessage: error.message } : { key: 'docShare.patientActionError' }),
      })
    } finally {
      setBusyId(null)
    }
  }

  async function handleDoctorDownload(doc) {
    if (busyId !== null) return
    setBusyId(`download:${doc.id}`)
    setFeedback(null)
    try {
      await downloadAppointmentDocument(appointment.id, doc.id, doc.filename)
    } catch (error) {
      if (error.status === 404) {
        setState(current => ({
          ...current,
          shared: current.shared.filter(item => item.id !== doc.id),
        }))
        setFeedback({ type: 'error', key: 'docShare.doctorUnavailable' })
        if (inConsultation) reload()
      } else {
        setFeedback({
          type: 'error',
          ...(error.message ? { rawMessage: error.message } : { key: 'docShare.doctorLoadError' }),
        })
      }
    } finally {
      setBusyId(null)
    }
  }

  const feedbackMessage = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''

  if (isDoctor) {
    return (
      <section aria-labelledby="doctor-shared-docs-heading" className="mt-6 rounded-2xl border border-[#D9D1C5] bg-white p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-[#0F2747]" id="doctor-shared-docs-heading">
          {t('docShare.doctorTitle')}
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[#43545F]">
          {isEligible ? t('docShare.doctorCopy') : t('docShare.doctorExpiredCopy')}
        </p>

        {feedbackMessage && (
          <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700" role="alert">
            {feedbackMessage}
          </p>
        )}

        {isEligible && loading && (
          <p className="mt-3 text-xs text-[#5B6B76]">{t('docShare.doctorLoading')}</p>
        )}

        {isEligible && !loading && state.error && (
          <div className="mt-3">
            <p className="text-xs text-red-700" role="alert">{t(state.error.status === 404 ? 'docShare.doctorExpiredCopy' : 'docShare.doctorLoadError')}</p>
            <button className="mt-2 rounded-lg bg-[#0F2747] px-3 py-1.5 text-xs font-semibold text-white" onClick={reload} type="button">
              {t('common.tryAgain')}
            </button>
          </div>
        )}

        {inConsultation && isEligible && !state.error && (
          <button className="consultation-secondary-button mt-3" disabled={loading || busyId !== null} onClick={reload} type="button">
            {t('docShare.refresh')}
          </button>
        )}

        {isEligible && !loading && !state.error && state.shared.length === 0 && (
          <p className="mt-3 rounded-xl border border-dashed border-[#D9D1C5] bg-[#FCFBF8] p-3 text-xs text-[#5B6B76]">
            {t('docShare.doctorEmpty')}
          </p>
        )}

        {isEligible && !loading && !state.error && state.shared.length > 0 && (
          <ul className="mt-3 divide-y divide-[#EAE5DA] rounded-xl border border-[#D9D1C5]">
            {state.shared.map(doc => (
              <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" key={doc.id}>
                <div className="min-w-0 flex-1">
                  <p className="[overflow-wrap:anywhere] text-sm font-semibold text-[#0F2747]">{doc.filename}</p>
                  <p className="text-xs text-[#5B6B76]">
                    {docTypeLabel(doc.mimeType)} · {formatDocSize(doc.byteSize, locale)}
                    {doc.sharedAt ? ` · ${t('docShare.sharedOn', { date: formatDate(doc.sharedAt, locale) })}` : ''}
                  </p>
                </div>
                <button
                  className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-[#0F2747]/30 px-3 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6] disabled:opacity-60"
                  disabled={busyId !== null}
                  onClick={() => handleDoctorDownload(doc)}
                  type="button"
                >
                  {busyId === `download:${doc.id}` ? t('docShare.doctorDownloading') : t('docShare.doctorDownload')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )
  }

  return (
    <section aria-labelledby="patient-shared-docs-heading" className="mt-6 rounded-2xl border border-[#D9D1C5] bg-white p-5 sm:p-6">
      <h2 className="text-lg font-semibold text-[#0F2747]" id="patient-shared-docs-heading">
        {t('docShare.patientTitle')}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-[#43545F]">
        {isEligible
          ? t('docShare.patientActiveCopy', { name: appointment.doctor.fullName })
          : t('docShare.patientExpiredCopy')}
      </p>
      {appointment.status === 'rescheduled' && (
        <p className="mt-2 rounded-lg border border-[#E5DEC9] bg-[#F8F6F1] px-3 py-2 text-xs text-[#43545F]">
          {t('docShare.patientRescheduledCopy')}
        </p>
      )}

      {feedbackMessage && (
        <p
          className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedbackMessage}
        </p>
      )}

      {loading && <p className="mt-3 text-xs text-[#5B6B76]">{t('docShare.bookingLoading')}</p>}

      {!loading && state.error && (
        <div className="mt-3">
          <p className="text-xs text-red-700">{t('docShare.patientActionError')}</p>
          <button className="mt-2 rounded-lg bg-[#0F2747] px-3 py-1.5 text-xs font-semibold text-white" onClick={reload} type="button">
            {t('common.tryAgain')}
          </button>
        </div>
      )}

      {!loading && !state.error && (
        <>
          <div className="mt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5B6B76]">
              {t('docShare.patientCurrentlyShared', { name: appointment.doctor.fullName })}
            </h3>
            {state.shared.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-[#D9D1C5] bg-[#FCFBF8] p-3 text-xs text-[#5B6B76]">
                {t('docShare.patientNoneShared')}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-[#EAE5DA] rounded-xl border border-[#D9D1C5]">
                {state.shared.map(doc => (
                  <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" key={doc.id}>
                    <div className="min-w-0 flex-1">
                      <p className="[overflow-wrap:anywhere] text-sm font-semibold text-[#0F2747]">{doc.filename}</p>
                      <p className="text-xs text-[#5B6B76]">
                        {docTypeLabel(doc.mimeType)} · {formatDocSize(doc.byteSize, locale)}
                      </p>
                    </div>
                    <button
                      className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                      disabled={busyId !== null}
                      onClick={() => handleRevoke(doc.id)}
                      type="button"
                    >
                      {busyId === `revoke:${doc.id}` ? t('docShare.patientRevoking') : t('docShare.patientRevokeButton')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {isEligible && state.owned.length === 0 && <p className="mt-3 text-xs text-[#5B6B76]">{t('docShare.patientNoUploads')}</p>}

          {isEligible && unsharedOwned.length > 0 && (
            <div className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5B6B76]">
                {t('docShare.patientAvailableToShare')}
              </h3>
              <button className="consultation-secondary-button mt-2" disabled={busyId !== null} onClick={event => requestConsent(event, unsharedOwned, true)} type="button">
                {busyId === 'share:all' ? t('docShare.patientSharing') : t('docShare.patientShareAll')}
              </button>
              {consent && (
                <div aria-label={t('docShare.confirmShare')} className="mt-3 rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-3" role="group">
                  <p className="text-sm text-[#0F2747]">
                    {consent.all
                      ? t('docShare.consentAll', { name: appointment.doctor.fullName, count: consent.documents.length })
                      : t('docShare.consentOne', { name: appointment.doctor.fullName, filename: consent.documents[0].filename })}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button className="consultation-secondary-button" onClick={cancelConsent} ref={consentCancel} type="button">{t('dialog.cancel')}</button>
                    <button className="consultation-primary-button" disabled={busyId !== null} onClick={handleShare} type="button">{t('docShare.confirmShare')}</button>
                  </div>
                </div>
              )}
              <ul className="mt-2 divide-y divide-[#EAE5DA] rounded-xl border border-[#D9D1C5] bg-[#FCFBF8]">
                {unsharedOwned.map(doc => (
                  <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between" key={doc.id}>
                    <div className="min-w-0 flex-1">
                      <p className="[overflow-wrap:anywhere] text-sm font-medium text-[#0F2747]">{doc.filename}</p>
                      <p className="text-xs text-[#5B6B76]">
                        {docTypeLabel(doc.mimeType)} · {formatDocSize(doc.byteSize, locale)}
                      </p>
                    </div>
                    <button
                      className="inline-flex min-h-9 shrink-0 items-center rounded-lg bg-[#2C7A68] px-3 text-xs font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                      disabled={busyId !== null}
                      onClick={event => requestConsent(event, [doc])}
                      type="button"
                    >
                      {busyId === `share:${doc.id}` ? t('docShare.patientSharing') : t('docShare.patientShareButton')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}
