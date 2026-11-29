import { useState } from 'react'
import { formatFee } from '../lib/appointment-format.js'

const STATUS_STYLES = {
  paid: 'border-[#2C7A68]/30 bg-[#E4EFE9] text-[#174E43]',
  pending: 'border-[#0F2747]/20 bg-[#EBF0F5] text-[#0F2747]',
  failed: 'border-rose-200 bg-rose-50 text-rose-800',
  refund_required: 'border-amber-300 bg-amber-50 text-amber-900',
  refund_pending: 'border-[#0F2747]/20 bg-[#EBF0F5] text-[#0F2747]',
  refund_failed: 'border-rose-200 bg-rose-50 text-rose-800',
  partially_refunded: 'border-amber-300 bg-amber-50 text-amber-900',
  refunded: 'border-[#2C7A68]/30 bg-[#E4EFE9] text-[#174E43]',
  reconciliation_required: 'border-amber-300 bg-amber-50 text-amber-900',
}

function resolvePaymentBadge(payment) {
  if (!payment) return 'free'
  if (payment.refundStatus === 'refund_required') return 'refund_required'
  if (payment.refundStatus === 'refund_pending') return 'refund_pending'
  if (payment.refundStatus === 'refund_failed') return 'refund_failed'
  if (payment.refundStatus === 'partially_refunded') return 'partially_refunded'
  if (payment.refundStatus === 'refunded') return 'refunded'
  if (payment.status === 'reconciliation_required') return 'reconciliation_required'
  if (payment.status === 'captured') return 'paid'
  if (['created', 'checkout_started', 'uncertain'].includes(payment.status)) return 'pending'
  return 'failed'
}

export function PaymentSummary({ payment, feeSnapshot, locale = 'en-IN', t }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState('')

  if (!payment) {
    if (feeSnapshot === 0 || feeSnapshot == null) {
      return (
        <div className="mt-3 rounded-xl border border-[#D9D1C5] bg-[#FFFDF9] px-3.5 py-2.5 text-xs text-[#43545F]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#0F2747]">{t('payment.statusTitle')}</span>
            <span className="rounded-full border border-[#2C7A68]/25 bg-[#E4EFE9] px-2.5 py-0.5 text-[11px] font-semibold text-[#174E43]">
              {t('payment.statusFree')}
            </span>
          </div>
        </div>
      )
    }
    return null
  }

  const badgeKey = resolvePaymentBadge(payment)
  const statusLabel = {
    paid: t('payment.statusPaid'),
    pending: t('payment.statusPending'),
    failed: t('payment.statusFailed'),
    refund_required: t('payment.statusRefundRequired'),
    refund_pending: t('payment.statusRefundPending'),
    refund_failed: t('payment.statusRefundFailed'),
    partially_refunded: t('payment.statusPartiallyRefunded'),
    refunded: t('payment.statusRefunded'),
    reconciliation_required: t('payment.statusReconciliation'),
  }[badgeKey]

  const authoritativePaise = payment.amountPaise != null
    ? Number(payment.amountPaise)
    : Math.round(Number(feeSnapshot ?? 0) * 100)
  const refundedPaise = Number(payment.refundedPaise ?? 0)
  const outstandingPaise = Math.max(0, authoritativePaise - refundedPaise)
  const formattedAmount = formatFee(authoritativePaise / 100, locale)
  const formattedRefunded = formatFee(refundedPaise / 100, locale)
  const formattedOutstanding = formatFee(outstandingPaise / 100, locale)
  const isCapturedOrLater = ['captured', 'reconciliation_required'].includes(payment.status)
    || ['refund_required', 'refund_pending', 'refund_failed', 'partially_refunded', 'refunded'].includes(payment.refundStatus)
  const hasOutstandingRefund = ['refund_required', 'refund_pending', 'refund_failed', 'partially_refunded'].includes(payment.refundStatus)
    && outstandingPaise > 0

  const transactionRows = [
    payment.razorpayOrderId ? { key: 'order', label: t('payment.orderRef'), value: payment.razorpayOrderId } : null,
    payment.razorpayPaymentId ? { key: 'payment', label: t('payment.paymentRef'), value: payment.razorpayPaymentId } : null,
    payment.razorpayRefundId ? { key: 'refund', label: t('payment.refundRef'), value: payment.razorpayRefundId } : null,
  ].filter(Boolean)

  async function copyValue(key, value) {
    try {
      await navigator.clipboard?.writeText(value)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(current => (current === key ? '' : current)), 2000)
    } catch {
      // Clipboard may be unavailable in restricted contexts; ignore silently.
    }
  }

  return (
    <section aria-label={t('payment.statusTitle')} className="mt-3.5 rounded-xl border border-[#D9D1C5] bg-[#FFFDF9] p-3.5 text-xs text-[#43545F]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-[13px] font-semibold text-[#0F2747]">{t('payment.statusTitle')}</strong>
        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_STYLES[badgeKey]}`}>
          {statusLabel}
        </span>
      </div>

      {payment.mode === 'test' && (
        <p className="mt-1.5 text-[11px] font-medium text-[#2C7A68]">
          {t('payment.testModeBadge')}
        </p>
      )}

      <dl className="mt-2.5 space-y-1.5 border-t border-[#EAE5DA] pt-2.5">
        <div className="flex items-center justify-between gap-2">
          <dt>{isCapturedOrLater ? t('payment.amountPaid') : t('payment.consultationFee')}</dt>
          <dd className="font-semibold text-[#0F2747]">{formattedAmount}</dd>
        </div>
        {refundedPaise > 0 && (
          <div className="flex items-center justify-between gap-2 text-[#174E43]">
            <dt>{t('payment.refundedAmount')}</dt>
            <dd className="font-semibold">{formattedRefunded}</dd>
          </div>
        )}
        {hasOutstandingRefund && (
          <div className="flex items-center justify-between gap-2 text-amber-900">
            <dt>{t('payment.outstandingRefund')}</dt>
            <dd className="font-semibold">{formattedOutstanding}</dd>
          </div>
        )}
      </dl>

      {payment.refundStatus === 'refund_required' && (
        <p className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 leading-relaxed text-amber-900" role="status">
          {t('payment.refundRequiredNote')}
        </p>
      )}
      {payment.refundStatus === 'refund_pending' && (
        <p className="mt-2.5 rounded-lg border border-[#0F2747]/20 bg-[#EBF0F5] px-2.5 py-2 leading-relaxed text-[#0F2747]" role="status">
          {t('payment.refundPendingNote')}
        </p>
      )}
      {payment.refundStatus === 'refund_failed' && (
        <p className="mt-2.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 leading-relaxed text-rose-800" role="status">
          {t('payment.refundFailedNote')}
        </p>
      )}

      {transactionRows.length > 0 && (
        <div className="mt-2.5 border-t border-[#EAE5DA] pt-2">
          <button
            aria-expanded={detailsOpen}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F2747] hover:text-[#2C7A68]"
            onClick={() => setDetailsOpen(open => !open)}
            type="button"
          >
            <span>{detailsOpen ? t('payment.hideDetails') : t('payment.showDetails')}</span>
            <span aria-hidden="true">{detailsOpen ? '▴' : '▾'}</span>
          </button>

          {detailsOpen && (
            <dl className="mt-2 space-y-1.5 rounded-lg border border-[#EAE5DA] bg-[#F8F6F1] p-2.5">
              {transactionRows.map(row => (
                <div className="flex flex-wrap items-center justify-between gap-2" key={row.key}>
                  <dt className="text-[11px] text-[#5B6B76]">{row.label}</dt>
                  <dd className="flex items-center gap-1.5">
                    <code className="break-all font-mono text-[11px] text-[#0F2747]">{row.value}</code>
                    <button
                      className="rounded border border-[#D9D1C5] bg-white px-1.5 py-0.5 text-[10px] font-semibold text-[#0F2747] hover:border-[#2C7A68]"
                      onClick={() => copyValue(row.key, row.value)}
                      type="button"
                    >
                      {copiedKey === row.key ? t('payment.copied') : t('payment.copyId')}
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}
    </section>
  )
}
