import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useModalDialog } from '../hooks/useModalDialog.js'
import { formatAppointmentDate, formatAppointmentTime, formatFee } from '../lib/appointment-format.js'
import {
  bookAppointment,
  createPaymentOrder,
  getPaymentConfig,
  listMyDocuments,
  reconcileBookingPayment,
  rescheduleAppointment,
  shareAppointmentDocument,
  verifyPayment,
} from '../lib/api.js'
import { loadRazorpayCheckout } from '../lib/razorpay.js'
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

function loadBookingAttempt(storageKey) {
  try {
    const attempt = JSON.parse(sessionStorage.getItem(storageKey))
    if (typeof attempt?.idempotencyKey === 'string' || Number.isSafeInteger(attempt?.paymentId)) return attempt
  } catch {
    // The dialog still tracks the attempt for its lifetime when storage is unavailable.
  }
  return null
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
  const [paymentConfigState, setPaymentConfigState] = useState({ key: null, enabled: false, paymentRequired: true, mode: 'test', keyId: null })
  const [paymentStage, setPaymentStage] = useState('idle') // idle | creating | checkout | verifying
  const [retryCheckout, setRetryCheckout] = useState(null)
  const [attemptState, setAttemptState] = useState(null)
  const paymentOperation = useRef(0)

  const returnTo = useMemo(() => {
    const params = new URLSearchParams({ date: slot.date, slot: String(slot.id) })
    if (rescheduleFrom) params.set('rescheduleFrom', String(rescheduleFrom))
    return `/doctors/${doctor.id}?${params.toString()}`
  }, [doctor.id, rescheduleFrom, slot.date, slot.id])
  const loginUrl = `/login?${new URLSearchParams({ returnTo }).toString()}`
  const registerUrl = `/register?${new URLSearchParams({ role: 'patient', returnTo }).toString()}`
  const patientCanConfirm = status === 'authenticated' && currentUser?.role === 'patient'
  const restrictedRole = status === 'authenticated' && currentUser?.role !== 'patient'
  const isPaidSlot = !rescheduleFrom && Number(slot.fee) > 0
  const docsKey = patientCanConfirm ? `patient:${currentUser.id}` : null
  const paymentConfigKey = patientCanConfirm && isPaidSlot ? `paycfg:${currentUser.id}:${slot.id}` : null

  useEffect(() => {
    if (!paymentConfigKey || typeof getPaymentConfig !== 'function') return undefined
    const controller = new AbortController()
    const currentKey = paymentConfigKey
    getPaymentConfig(controller.signal)
      .then(cfg => {
        setPaymentConfigState({
          key: currentKey,
          enabled: Boolean(cfg?.enabled),
          paymentRequired: cfg?.paymentRequired ?? Boolean(cfg?.enabled),
          mode: cfg?.mode ?? 'test',
          keyId: cfg?.keyId ?? null,
        })
      })
      .catch(err => {
        if (err.name !== 'AbortError') {
          setPaymentConfigState({ key: currentKey, enabled: false, paymentRequired: true, mode: 'test', keyId: null })
        }
      })
    return () => controller.abort()
  }, [paymentConfigKey])

  const paymentConfig = {
    loading: Boolean(paymentConfigKey) && paymentConfigState.key !== paymentConfigKey,
    enabled: paymentConfigState.key === paymentConfigKey && paymentConfigState.enabled,
    paymentRequired: paymentConfigState.key === paymentConfigKey ? paymentConfigState.paymentRequired : true,
    mode: paymentConfigState.mode,
    keyId: paymentConfigState.keyId,
  }
  const isPaidBooking = isPaidSlot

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

  async function finishDocumentSharing(appointmentId) {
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
    setPaymentStage('idle')
  }

  const attemptStorageKey = `medreach:booking:${currentUser?.id}:${slot?.id}`
  const savedAttempt = attemptState?.storageKey === attemptStorageKey
    ? attemptState.attempt
    : loadBookingAttempt(attemptStorageKey)
  const attemptIdentity = savedAttempt?.idempotencyKey ?? savedAttempt?.paymentId
  const canContinue = retryCheckout?.identity === attemptIdentity && retryCheckout?.evidence
  const checkingPayment = Boolean(savedAttempt?.phase || savedAttempt?.opened) && !canContinue

  function saveAttempt(attempt) {
    setAttemptState({ storageKey: attemptStorageKey, attempt })
    try {
      if (attempt) sessionStorage.setItem(attemptStorageKey, JSON.stringify(attempt))
      else sessionStorage.removeItem(attemptStorageKey)
    } catch {
      // Restrictive browser settings may prevent storage.
    }
  }

  function stopPayment(message) {
    setError(message)
    submittingRef.current = false
    setPending(false)
    setPaymentStage('idle')
  }

  async function finishPaidBooking(appointmentId) {
    saveAttempt(null)
    setConfirmedAppointmentId(appointmentId)
    window.dispatchEvent(new Event('medreach:notifications-changed'))
    await finishDocumentSharing(appointmentId)
  }

  function paymentError(error) {
    if (error.code === 'SLOT_UNAVAILABLE_REFUND_REQUIRED') return t('payment.latePaymentRefund')
    if (error.code === 'SLOT_UNAVAILABLE') return t('booking.slotTaken')
    if (['PAYMENT_PROVIDER_UNAVAILABLE', 'PAYMENT_LIVE_MODE_DISABLED'].includes(error.code)) {
      return t('payment.providerUnavailable')
    }
    return error.message || t('payment.paymentFailed')
  }

  async function startPaidCheckout() {
    if (submittingRef.current || pending || (!checkingPayment && !paymentConfig.enabled)) return
    submittingRef.current = true
    const operation = ++paymentOperation.current
    setPending(true)
    setPaymentStage(checkingPayment ? 'verifying' : 'creating')
    setError('')

    const attempt = savedAttempt ?? {
      idempotencyKey: typeof crypto?.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pay_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      opened: false,
    }
    saveAttempt(attempt)
    setRetryCheckout(null)

    let orderData
    try {
      if (canContinue) {
        const options = attempt.paymentId ? { resume: canContinue, paymentId: attempt.paymentId } : { resume: canContinue }
        orderData = await createPaymentOrder(slot.id, attempt.idempotencyKey, options)
      } else if (checkingPayment) {
        orderData = await reconcileBookingPayment(attempt.paymentId
          ? { paymentId: attempt.paymentId, checkRetry: true }
          : { idempotencyKey: attempt.idempotencyKey })
      } else {
        orderData = await createPaymentOrder(slot.id, attempt.idempotencyKey)
      }
    } catch (error) {
      if (operation !== paymentOperation.current) return
      stopPayment(paymentError(error))
      if (error.code === 'SLOT_UNAVAILABLE') onUnavailable()
      return
    }
    if (operation !== paymentOperation.current) return

    if (orderData.appointmentId) {
      await finishPaidBooking(orderData.appointmentId)
      return
    }
    if (orderData.recoveryPaymentId) {
      saveAttempt({ paymentId: orderData.recoveryPaymentId, phase: 'opened' })
      stopPayment(t('payment.bookingPaymentPending'))
      return
    }
    if (orderData.payment.status === 'reconciliation_required') {
      stopPayment(orderData.payment.failureCode === 'LATE_PAYMENT_SLOT_UNAVAILABLE'
        ? t('payment.latePaymentRefund') : t('payment.bookingPaymentReview'))
      return
    }
    if (checkingPayment || !orderData.checkout) {
      const evidence = orderData.checkoutRetry
      const allowUnattempted = orderData.reservationExpired === true || orderData.payment.status === 'cancelled_checkout'
        || ['dismissed', 'unopened'].includes(attempt.phase)
      if (attempt.phase !== 'verifying' && (evidence === 'failed' || (evidence === 'unattempted' && allowUnattempted))) {
        setRetryCheckout({ identity: attemptIdentity, evidence })
        stopPayment(t('payment.bookingPaymentCanContinue'))
        return
      }
      if (!checkingPayment && !attempt.phase && !attempt.opened) saveAttempt({ ...attempt, phase: 'unopened' })
      stopPayment(t('payment.bookingPaymentPending'))
      return
    }

    let RazorpayCtor
    try {
      RazorpayCtor = await loadRazorpayCheckout()
    } catch {
      if (operation !== paymentOperation.current) return
      stopPayment(t('payment.scriptLoadFailed'))
      return
    }
    if (operation !== paymentOperation.current) return

    setPaymentStage('checkout')
    let verifying = false
    let dismissed = false
    const onDismiss = () => {
      if (dismissed || verifying || operation !== paymentOperation.current) return
      dismissed = true
      saveAttempt({ ...attempt, phase: 'dismissed' })
      stopPayment(t('payment.bookingPaymentPending'))
    }
    const checkoutOptions = {
      key: orderData.checkout.keyId,
      amount: orderData.checkout.amountPaise,
      currency: orderData.checkout.currency,
      name: 'MedReach',
      description: `${doctor.fullName} · ${t('booking.duration')}`,
      order_id: orderData.checkout.orderId,
      prefill: {
        name: currentUser?.fullName ?? '',
        email: currentUser?.email ?? '',
      },
      theme: { color: '#2C7A68' },
      modal: { ondismiss: onDismiss },
      handler: async response => {
        if (verifying) return
        verifying = true
        const verification = ++paymentOperation.current
        submittingRef.current = true
        setPending(true)
        setRetryCheckout(null)
        saveAttempt({ ...attempt, phase: 'verifying' })
        setPaymentStage('verifying')
        try {
          const verified = await verifyPayment({
            razorpayOrderId: response.razorpay_order_id,
            razorpayPaymentId: response.razorpay_payment_id,
            razorpaySignature: response.razorpay_signature,
          })
          if (verification === paymentOperation.current) await finishPaidBooking(verified.appointmentId)
        } catch (error) {
          if (verification === paymentOperation.current) stopPayment(paymentError(error))
        }
      },
    }

    try {
      const rzp = new RazorpayCtor(checkoutOptions)
      rzp.on?.('payment.failed', () => {
        if (!verifying && typeof rzp.close === 'function') {
          rzp.close()
          onDismiss()
        }
      })
      saveAttempt({ ...attempt, phase: 'opened' })
      rzp.open()
    } catch {
      stopPayment(t('payment.bookingPaymentPending'))
    }
  }

  async function confirmAppointment() {
    if (submittingRef.current || pending) return
    if (isPaidBooking && !confirmedAppointmentId) {
      await startPaidCheckout()
      return
    }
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

      await finishDocumentSharing(appointmentId)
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

            {isPaidBooking ? (
              <div className="mt-4 rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[#0F2747]">{t('payment.breakdownTitle')}</h3>
                  <span className="rounded-full bg-[#E4EFE9] px-2.5 py-0.5 text-[11px] font-semibold text-[#174E43]">
                    {t('payment.testModeBadge')}
                  </span>
                </div>
                <dl className="mt-2 space-y-1 text-xs text-[#43545F]">
                  <div className="flex justify-between">
                    <dt>{t('payment.consultationFee')}</dt>
                    <dd className="font-medium text-[#0F2747]">{formatFee(slot.fee, locale)}</dd>
                  </div>
                  <div className="flex justify-between border-t border-[#E5DEC9] pt-1.5 text-sm font-semibold text-[#0F2747]">
                    <dt>{t('payment.totalPayable')}</dt>
                    <dd>{formatFee(slot.fee, locale)}</dd>
                  </div>
                </dl>
                {!paymentConfig.loading && !paymentConfig.enabled && (
                  <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="status">
                    {t('payment.providerUnavailable')}
                  </p>
                )}
              </div>
            ) : (
              <p className="booking-dialog__copy">
                {rescheduleFrom
                  ? t('booking.currentStays')
                  : t('booking.reservedAfter')}
                {' '}{t('booking.noPayment')}
              </p>
            )}
            {error && <p className="booking-dialog__error" role="alert">{error}</p>}
            <button
              className="booking-dialog__primary"
              disabled={pending || (isPaidBooking && !checkingPayment && (paymentConfig.loading || !paymentConfig.enabled))}
              onClick={confirmAppointment}
              type="button"
            >
              {isPaidBooking
                ? paymentStage === 'creating'
                  ? t('payment.creatingOrder')
                  : paymentStage === 'verifying'
                    ? t('payment.verifying')
                    : checkingPayment ? t('payment.checkBookingPayment')
                      : canContinue ? t('payment.continueBookingCheckout') : t('payment.payAndBook', { fee: formatFee(slot.fee, locale) })
                : pending
                  ? t('booking.confirming')
                  : rescheduleFrom
                    ? t('booking.confirmNewTime')
                    : t('booking.confirm')}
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
