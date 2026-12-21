import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { issueAdminRefund, listAdminRefunds } from '../lib/api.js'
import { formatAppointmentDate, formatAppointmentTime, formatFee } from '../lib/appointment-format.js'

const REFUND_FILTERS = [
  'refund_required',
  'refund_failed',
  'refund_pending',
  'partially_refunded',
  'refunded',
]

const STATUS_BADGE_MAP = {
  refund_required: 'pending',
  refund_pending: 'pending',
  refund_failed: 'rejected',
  partially_refunded: 'approved',
  refunded: 'approved',
}

const STATUS_LABEL_KEY = {
  refund_required: 'payment.statusRefundRequired',
  refund_pending: 'payment.statusRefundPending',
  refund_failed: 'payment.statusRefundFailed',
  partially_refunded: 'payment.statusPartiallyRefunded',
  refunded: 'payment.statusRefunded',
}

function formatDateTime(value, locale) {
  return `${formatAppointmentDate(value, { locale, short: true })}, ${formatAppointmentTime(value, locale)}`
}

function CopyableTransactionRow({ label, value, copyLabel, copiedLabel }) {
  const [copied, setCopied] = useState(false)
  if (!value) return null

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable in restricted browser contexts.
    }
  }

  return (
    <div>
      <dt>{label}</dt>
      <dd className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <span>{value}</span>
        <button
          className="!min-h-7 !px-2 !py-0.5 !text-xs font-sans"
          onClick={handleCopy}
          type="button"
        >
          {copied ? copiedLabel : copyLabel}
        </button>
      </dd>
    </div>
  )
}

export function AdminRefundsPage() {
  const { language, t } = useLanguage()
  const locale = language === 'hi' ? 'hi-IN' : 'en-IN'
  const [status, setStatus] = useState('refund_required')
  const [allItems, setAllItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionSuccess, setActionSuccess] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [confirmId, setConfirmId] = useState(null)
  const [expandedIds, setExpandedIds] = useState(() => new Set())
  const [reload, setReload] = useState(0)
  const confirmHeadingRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    listAdminRefunds('', controller.signal)
      .then(result => {
        if (!controller.signal.aborted) {
          setAllItems(result?.payments ?? [])
          setError('')
        }
      })
      .catch(cause => {
        if (cause.name !== 'AbortError') {
          setError(t('adminRefunds.loadError'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [reload, t])

  useEffect(() => {
    if (confirmId) confirmHeadingRef.current?.focus()
  }, [confirmId])

  const counts = useMemo(() => {
    const map = Object.fromEntries(REFUND_FILTERS.map(key => [key, 0]))
    for (const item of allItems) {
      if (item.refundStatus in map) map[item.refundStatus] += 1
    }
    return map
  }, [allItems])

  const visibleItems = useMemo(
    () => allItems.filter(item => item.refundStatus === status),
    [allItems, status],
  )

  function toggleDetails(id) {
    setExpandedIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function statusLabel(refundStatus) {
    const key = STATUS_LABEL_KEY[refundStatus]
    return key ? t(key) : refundStatus
  }

  async function handleConfirmedRefund(item) {
    if (!item || busyId) return
    setConfirmId(null)
    setBusyId(item.id)
    setActionError('')
    setActionSuccess('')
    try {
      const res = await issueAdminRefund(item.id)
      setActionSuccess(
        t('adminRefunds.actionSuccess', {
          id: item.id,
          status: statusLabel(res.payment.refundStatus),
        }),
      )
      setStatus(res.payment.refundStatus)
      setLoading(true)
      setReload(v => v + 1)
    } catch (cause) {
      setActionError(cause.message || t('adminRefunds.actionError'))
      setLoading(true)
      setReload(v => v + 1)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="verification-workspace">
      <PublicHeader allowLanguageToggle />
      <main className="verification-shell verification-shell-wide">
        <p className="verification-eyebrow">{t('adminRefunds.eyebrow')}</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1>{t('adminRefunds.title')}</h1>
          <Link className="text-sm font-semibold text-[#2C7A68] hover:underline" to="/admin/doctor-verifications">
            {t('adminRefunds.backToVerifications')}
          </Link>
        </div>
        <p className="verification-intro">{t('adminRefunds.subtitle')}</p>

        <div className="verification-filters" role="group" aria-label={t('adminRefunds.filterLabel')}>
          {REFUND_FILTERS.map(value => (
            <button
              aria-pressed={status === value}
              disabled={loading}
              key={value}
              onClick={() => {
                setStatus(value)
                setConfirmId(null)
                setActionError('')
                setActionSuccess('')
              }}
              type="button"
            >
              {statusLabel(value)} ({counts[value] ?? 0})
            </button>
          ))}
        </div>

        {actionSuccess && <p className="verification-success" role="status">{actionSuccess}</p>}
        {actionError && <p className="verification-notice" role="alert">{actionError}</p>}
        {loading && <p role="status">{t('adminRefunds.loading')}</p>}
        {error && (
          <div className="verification-notice" role="alert">
            <p>{error}</p>
            <button
              onClick={() => {
                setLoading(true)
                setReload(v => v + 1)
              }}
              type="button"
            >
              {t('common.tryAgain')}
            </button>
          </div>
        )}

        {!loading && !error && visibleItems.length === 0 && (
          <p className="verification-panel">{t('adminRefunds.emptyTitle', { status: statusLabel(status) })}</p>
        )}

        {!loading && visibleItems.length > 0 && (
          <div className="verification-list">
            {visibleItems.map(item => {
              const isExpanded = expandedIds.has(item.id)
              const isConfirming = confirmId === item.id
              const canIssue = ['refund_required', 'refund_failed', 'partially_refunded'].includes(item.refundStatus)
                && !item.refundReviewRequired
                && Number(item.outstandingRefundPaise ?? 0) > 0
              const isRetry = item.refundStatus === 'refund_failed'

              return (
                <article className="verification-panel" key={item.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="verification-badge" data-status={STATUS_BADGE_MAP[item.refundStatus] ?? 'pending'}>
                      {statusLabel(item.refundStatus)}
                    </span>
                    <span className="text-xs font-semibold text-[#346b5f]">
                      {t('adminRefunds.testMode')}
                      {item.appointmentId ? ` · ${t('adminRefunds.appointmentRef', { id: item.appointmentId })}` : ''}
                    </span>
                  </div>

                  <h2>
                    {item.patientName || 'Patient'} · {item.doctorName || 'Doctor'}
                  </h2>

                  <dl className="verification-details sm:grid-cols-4">
                    <div>
                      <dt>{t('adminRefunds.paidLabel')}</dt>
                      <dd>{formatFee((item.amountPaise ?? 0) / 100, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t('adminRefunds.refundedLabel')}</dt>
                      <dd>{formatFee((item.refundedPaise ?? 0) / 100, locale)}</dd>
                    </div>
                    <div>
                      <dt>{t('adminRefunds.outstandingLabel')}</dt>
                      <dd>{formatFee((item.outstandingRefundPaise ?? 0) / 100, locale)}</dd>
                    </div>
                    {item.refundRequestedAt && (
                      <div>
                        <dt>{t('adminRefunds.requestedAt')}</dt>
                        <dd>{formatDateTime(item.refundRequestedAt, locale)}</dd>
                      </div>
                    )}
                  </dl>

                  {item.refundFailureReason && item.refundFailureReason !== actionError && (
                    <p className="verification-notice" role="status">{item.refundFailureReason}</p>
                  )}
                  {(item.refundStatus === 'refund_pending' || item.refundReviewRequired) && (
                    <p className="verification-notice">{t('adminRefunds.manualReview')}</p>
                  )}

                  {isExpanded && (
                    <dl className="verification-details sm:grid-cols-3 border-t border-[#d6d6c9] pt-4">
                      <CopyableTransactionRow
                        copiedLabel={t('payment.copied')}
                        copyLabel={t('payment.copyId')}
                        label={t('payment.paymentRef')}
                        value={item.razorpayPaymentId}
                      />
                      <CopyableTransactionRow
                        copiedLabel={t('payment.copied')}
                        copyLabel={t('payment.copyId')}
                        label={t('payment.orderRef')}
                        value={item.razorpayOrderId}
                      />
                      <CopyableTransactionRow
                        copiedLabel={t('payment.copied')}
                        copyLabel={t('payment.copyId')}
                        label={t('payment.refundRef')}
                        value={item.razorpayRefundId}
                      />
                      {item.pendingRefundId && item.pendingRefundId !== item.razorpayRefundId && (
                        <CopyableTransactionRow
                          copiedLabel={t('payment.copied')}
                          copyLabel={t('payment.copyId')}
                          label={t('adminRefunds.pendingRefundRef')}
                          value={item.pendingRefundId}
                        />
                      )}
                    </dl>
                  )}

                  <div className="verification-actions !mb-0">
                    <button
                      aria-expanded={isExpanded}
                      onClick={() => toggleDetails(item.id)}
                      type="button"
                    >
                      {isExpanded ? t('adminRefunds.hideDetails') : t('adminRefunds.showDetails')}
                    </button>

                    {canIssue && !isConfirming && (
                      <button
                        className="verification-primary"
                        disabled={busyId === item.id}
                        onClick={() => {
                          setActionError('')
                          setActionSuccess('')
                          setConfirmId(item.id)
                        }}
                        type="button"
                      >
                        {busyId === item.id
                          ? t('adminRefunds.processing')
                          : isRetry
                            ? t('adminRefunds.retryRefund')
                            : t('adminRefunds.issueRefund')}
                      </button>
                    )}
                  </div>

                  {isConfirming && (
                    <div className="verification-confirmation" role="region" aria-labelledby={`confirm-refund-${item.id}`}>
                      <h3 id={`confirm-refund-${item.id}`} ref={confirmHeadingRef} tabIndex="-1">
                        {t('adminRefunds.confirmTitle')}
                      </h3>
                      <p>
                        {t('adminRefunds.confirmCopy', {
                          patient: item.patientName || 'Patient',
                          doctor: item.doctorName || 'Doctor',
                        })}
                      </p>
                      <div className="verification-actions !mb-0">
                        <button
                          className="verification-primary"
                          disabled={busyId === item.id}
                          onClick={() => handleConfirmedRefund(item)}
                          type="button"
                        >
                          {busyId === item.id ? t('adminRefunds.processing') : t('adminRefunds.confirmSubmit')}
                        </button>
                        <button
                          disabled={busyId === item.id}
                          onClick={() => setConfirmId(null)}
                          type="button"
                        >
                          {t('adminRefunds.confirmCancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}
