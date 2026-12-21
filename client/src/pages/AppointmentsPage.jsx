import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PatientAppointmentSections } from '../components/PatientAppointmentSections.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { listMyPayments, listPatientAppointments, reconcileBookingPayment } from '../lib/api.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { formatAppointmentDate, formatAppointmentTime } from '../lib/appointment-format.js'

function BookingPaymentRecovery({ onConfirmed }) {
  const { t, locale } = useLanguage()
  const [payments, setPayments] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [appointmentId, setAppointmentId] = useState(null)

  async function check(paymentId) {
    setBusy(true)
    setMessage('')
    try {
      if (paymentId == null) {
        const { payments: attempts } = await listMyPayments()
        const outstanding = attempts.filter(row => row.appointmentId == null)
        setPayments(outstanding)
        if (outstanding.length === 0) setMessage(t('payment.noBookingPayments'))
        return
      }
      const result = await reconcileBookingPayment({ paymentId })
      if (result.appointmentId) {
        setPayments(attempts => attempts.filter(row => row.id !== paymentId))
        setAppointmentId(result.appointmentId)
        window.dispatchEvent(new Event('medreach:notifications-changed'))
        onConfirmed()
      } else {
        setMessage(t(result.payment.status === 'reconciliation_required'
          ? 'payment.bookingPaymentReview' : 'payment.bookingPaymentPending'))
      }
    } catch (error) {
      setMessage(error.code === 'SLOT_UNAVAILABLE_REFUND_REQUIRED'
        ? t('payment.latePaymentRefund')
        : error.message || t('payment.paymentFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="verification-panel my-4" aria-label={t('payment.bookingRecoveryTitle')}>
      <button className="underline" type="button" disabled={busy} onClick={() => check()}>
        {t('payment.bookingRecoveryTitle')}
      </button>
      {payments?.length > 0 && (
        <ul className="mt-3 space-y-2">
          {payments.map(payment => (
            <li key={payment.id} className="flex flex-wrap items-center gap-x-3">
              <span>{payment.doctorName} · {formatAppointmentDate(payment.slotStartAt, { locale })} · {formatAppointmentTime(payment.slotStartAt, locale)}</span>
              <button className="underline" type="button" disabled={busy} onClick={() => check(payment.id)}>
                {t('payment.checkBookingPayment')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {busy && <p role="status">{t('payment.verifying')}</p>}
      {message && <p role="status">{message}</p>}
      {appointmentId && <Link className="underline" to={`/appointments/${appointmentId}`}>{t('payment.viewRecoveredAppointment')}</Link>}
    </section>
  )
}

export function AppointmentsPage() {
  const { t } = useLanguage()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, data: null, error: null })
  const retry = useCallback(() => setRequestVersion(version => version + 1), [])
  const requestKey = String(requestVersion)

  useEffect(() => {
    const controller = new AbortController()
    const currentKey = requestKey
    listPatientAppointments(controller.signal)
      .then(data => setState({ key: currentKey, data, error: null }))
      .catch(error => {
        if (error.name !== 'AbortError') setState({ key: currentKey, data: null, error })
      })
    return () => controller.abort()
  }, [requestKey])

  const loading = state.key !== requestKey

  return (
    <div className="patient-appointments-page min-h-screen">
      <PublicHeader editorial />
      <main className="patient-appointments-shell">
        <div className="patient-appointments__intro">
          <p>{t('appointments.eyebrow')}</p>
          <h1>{t('appointments.title')}</h1>
          <span>{t('appointments.copy')}</span>
        </div>

        {loading && <div className="patient-appointments__loading animate-pulse" aria-label={t('appointments.loading')}><div /><div /><div /></div>}
        {!loading && state.error && (
          <div className="patient-appointments__error">
            <h2>{t('appointments.loadError')}</h2>
            <p>{state.error.message}</p>
            <button onClick={retry} type="button">{t('common.tryAgain')}</button>
          </div>
        )}
        <BookingPaymentRecovery onConfirmed={retry} />
        {!loading && state.data && <PatientAppointmentSections appointments={state.data} />}
      </main>
      <PublicFooter />
    </div>
  )
}
