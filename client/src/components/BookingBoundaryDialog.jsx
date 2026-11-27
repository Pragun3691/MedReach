import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useModalDialog } from '../hooks/useModalDialog.js'
import { formatAppointmentDate, formatAppointmentTime, formatFee } from '../lib/appointment-format.js'
import {
  bookAppointment,
  listMyDocuments,
  rescheduleAppointment,
  shareAppointmentDocument,
} from '../lib/api.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { specializationDisplayName } from '../i18n/messages.js'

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

export function BookingBoundaryDialog({ doctor, slot, rescheduleFrom, onClose, onUnavailable }) {
  const { status, currentUser } = useAuth()
  const { language, locale, t } = useLanguage()
  const navigate = useNavigate()
  const closeButtonRef = useRef(null)
  const dialogRef = useRef(null)
  const submittingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [docsState, setDocsState] = useState({ key: null, items: [], error: false })
  const [selectedDocIds, setSelectedDocIds] = useState([])
  const [confirmedAppointmentId, setConfirmedAppointmentId] = useState(null)
  const [failedShares, setFailedShares] = useState([])

  const returnTo = useMemo(() => {
    const params = new URLSearchParams({ date: slot.date, slot: String(slot.id) })
    if (rescheduleFrom) params.set('rescheduleFrom', String(rescheduleFrom))
    return `/doctors/${doctor.id}?${params.toString()}`
  }, [doctor.id, rescheduleFrom, slot.date, slot.id])
  const loginUrl = `/login?${new URLSearchParams({ returnTo }).toString()}`
  const registerUrl = `/register?${new URLSearchParams({ role: 'patient', returnTo }).toString()}`
  const patientCanConfirm = status === 'authenticated' && currentUser?.role === 'patient'
  const restrictedRole = status === 'authenticated' && currentUser?.role !== 'patient'
  const docsKey = patientCanConfirm ? `patient:${currentUser.id}` : null

  useEffect(() => {
    if (!docsKey) return undefined
    const controller = new AbortController()
    const currentKey = docsKey
    listMyDocuments(controller.signal)
      .then(({ documents }) => {
        setDocsState({ key: currentKey, items: documents ?? [], error: false })
      })
      .catch(loadError => {
        if (loadError.name !== 'AbortError') {
          setDocsState({ key: currentKey, items: [], error: true })
        }
      })
    return () => controller.abort()
  }, [docsKey])

  const docsLoading = Boolean(docsKey) && docsState.key !== docsKey

  const guardedClose = useCallback(() => {
    if (pending) return
    if (confirmedAppointmentId) {
      navigate(`/appointments/${confirmedAppointmentId}`)
      return
    }
    onClose()
  }, [confirmedAppointmentId, navigate, onClose, pending])

  useModalDialog({ open: true, onClose: guardedClose, dialogRef, initialFocusRef: closeButtonRef })

  function toggleDocument(docId) {
    if (pending || confirmedAppointmentId) return
    setSelectedDocIds(current => (
      current.includes(docId) ? current.filter(id => id !== docId) : [...current, docId]
    ))
  }

  async function shareSelected(appointmentId, targetIds) {
    const results = await Promise.allSettled(
      targetIds.map(docId => shareAppointmentDocument(appointmentId, docId)),
    )
    const failed = []
    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        const docId = targetIds[index]
        const doc = docsState.items.find(item => item.id === docId)
        failed.push({ id: docId, filename: doc?.filename ?? `#${docId}` })
      }
    })
    return failed
  }

  async function confirmAppointment() {
    if (submittingRef.current || pending) return
    submittingRef.current = true
    setPending(true)
    setError('')

    try {
      let appointmentId = confirmedAppointmentId
      if (!appointmentId) {
        const result = rescheduleFrom
          ? await rescheduleAppointment(rescheduleFrom, slot.id)
          : await bookAppointment(slot.id)
        appointmentId = result.appointment.id
        setConfirmedAppointmentId(appointmentId)
        window.dispatchEvent(new Event('medreach:notifications-changed'))
      }

      const idsToShare = failedShares.length > 0
        ? failedShares.map(item => item.id)
        : selectedDocIds

      if (idsToShare.length === 0) {
        navigate(`/appointments/${appointmentId}`)
        return
      }

      const remainingFailures = await shareSelected(appointmentId, idsToShare)
      if (remainingFailures.length === 0) {
        navigate(`/appointments/${appointmentId}`)
        return
      }

      setFailedShares(remainingFailures)
      submittingRef.current = false
      setPending(false)
    } catch (submitError) {
      if (submitError.code === 'SLOT_UNAVAILABLE') {
        setError(t('booking.slotTaken'))
        onUnavailable()
      } else {
        setError(submitError.message)
      }
      submittingRef.current = false
      setPending(false)
    }
  }

  return (
    <div className="booking-dialog-backdrop" onMouseDown={event => event.target === event.currentTarget && guardedClose()} role="presentation">
      <section className="booking-dialog max-h-[90vh] overflow-y-auto" ref={dialogRef} role="dialog" aria-labelledby="booking-boundary-heading" aria-modal="true">
        <div className="booking-dialog__header">
          <div>
            <p className="profile-eyebrow">{rescheduleFrom ? t('booking.reschedule') : t('booking.selected')}</p>
            <h2 id="booking-boundary-heading">
              {patientCanConfirm
                ? rescheduleFrom ? t('booking.confirmNew') : t('booking.confirm')
                : restrictedRole ? t('booking.patientRequired') : t('booking.signInContinue')}
            </h2>
          </div>
          <button className="booking-dialog__close" disabled={pending} onClick={guardedClose} ref={closeButtonRef} type="button" aria-label={t('booking.closePrompt')}>×</button>
        </div>

        <div className="booking-dialog__summary">
          <p className="booking-dialog__doctor">{doctor.fullName}</p>
          <p className="booking-dialog__specialization">{doctor.specializations.map(item => specializationDisplayName(language, item.name)).join(' · ')}</p>
          <dl>
            <div>
              <dt>{t('booking.date')}</dt>
              <dd>{formatAppointmentDate(slot.startAt, { short: true, locale })}</dd>
            </div>
            <div>
              <dt>{t('booking.time')}</dt>
              <dd>{formatAppointmentTime(slot.startAt, locale)} IST · {t('booking.duration')}</dd>
            </div>
            <div>
              <dt>{t('booking.confirmFee')}</dt>
              <dd>{formatFee(slot.fee, locale)}</dd>
            </div>
          </dl>
        </div>

        {patientCanConfirm && !confirmedAppointmentId && (
          <>
            <div className="mt-4 rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4">
              <h3 className="text-sm font-semibold text-[#0F2747]">{t('docShare.bookingTitle')}</h3>
              <p className="mt-1 text-xs leading-relaxed text-[#43545F]">
                {t('docShare.bookingExplain', { name: doctor.fullName })}
              </p>

              {docsLoading && (
                <p className="mt-3 text-xs text-[#5B6B76]">{t('docShare.bookingLoading')}</p>
              )}

              {!docsLoading && docsState.error && (
                <p className="mt-3 text-xs text-[#43545F]">{t('docShare.bookingLoadError')}</p>
              )}

              {!docsLoading && !docsState.error && docsState.items.length === 0 && (
                <p className="mt-3 text-xs text-[#5B6B76]">{t('docShare.bookingEmpty')}</p>
              )}

              {!docsLoading && !docsState.error && docsState.items.length > 0 && (
                <ul className="mt-3 max-h-44 space-y-2 overflow-y-auto pr-1">
                  {docsState.items.map(doc => (
                    <li key={doc.id}>
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#D9D1C5] bg-white px-3 py-2 text-xs hover:border-[#2C7A68]">
                        <input
                          checked={selectedDocIds.includes(doc.id)}
                          className="mt-0.5 size-4 accent-[#2C7A68]"
                          disabled={pending}
                          onChange={() => toggleDocument(doc.id)}
                          type="checkbox"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block [overflow-wrap:anywhere] font-semibold text-[#0F2747]">{doc.filename}</span>
                          <span className="block text-[#5B6B76]">{docTypeLabel(doc.mimeType)} · {formatDocSize(doc.byteSize, locale)}</span>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}

              <Link className="mt-3 inline-flex text-xs font-semibold text-[#2C7A68] hover:underline" to="/profile#section-documents">
                {t('docShare.bookingManageLink')}
              </Link>
            </div>

            <p className="booking-dialog__copy">
              {rescheduleFrom
                ? t('booking.currentStays')
                : t('booking.reservedAfter')}
              {' '}{t('booking.noPayment')}
            </p>
            {error && <p className="booking-dialog__error" role="alert">{error}</p>}
            <button className="booking-dialog__primary" disabled={pending} onClick={confirmAppointment} type="button">
              {pending ? t('booking.confirming') : rescheduleFrom ? t('booking.confirmNewTime') : t('booking.confirm')}
            </button>
          </>
        )}

        {patientCanConfirm && confirmedAppointmentId && failedShares.length > 0 && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4" role="alert">
            <p className="text-sm font-semibold text-[#0F2747]">
              {t('docShare.bookingConfirmedShareFailed', { id: confirmedAppointmentId, count: failedShares.length })}
            </p>
            <ul className="mt-2 list-disc pl-5 text-xs text-[#43545F]">
              {failedShares.map(item => (
                <li className="[overflow-wrap:anywhere]" key={item.id}>{item.filename}</li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-4 text-xs font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                disabled={pending}
                onClick={confirmAppointment}
                type="button"
              >
                {pending ? t('docShare.bookingRetryingShare') : t('docShare.bookingRetryShare')}
              </button>
              <button
                className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/30 bg-white px-4 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6]"
                disabled={pending}
                onClick={() => navigate(`/appointments/${confirmedAppointmentId}`)}
                type="button"
              >
                {t('docShare.bookingContinueAppointment')}
              </button>
            </div>
          </div>
        )}

        {restrictedRole && <div className="booking-dialog__notice">{t('booking.restricted')}</div>}

        {status !== 'authenticated' && (
          <>
            <p className="booking-dialog__copy">{t('booking.signInCopy')}</p>
            <div className="booking-dialog__actions">
              <Link className="booking-dialog__primary" to={loginUrl}>{t('booking.logIn')}</Link>
              <Link className="booking-dialog__secondary" to={registerUrl}>{t('booking.createPatient')}</Link>
            </div>
          </>
        )}
      </section>
    </div>
  )
}
