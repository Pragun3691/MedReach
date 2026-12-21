export const definiteRefundRejection = 'The refund request was rejected. Check the payment and provider balance before retrying.'
export const definiteRefundFailure = 'The provider confirmed that this refund attempt failed.'
export const uncertainRefundOutcome = 'Refund outcome needs manual reconciliation before any retry.'

export function bookingRefundRetryNeedsReview(row) {
  return row.refund_status === 'refund_failed'
    && ![definiteRefundRejection, definiteRefundFailure].includes(row.refund_failure_reason)
}

export function medicineRefundNeedsReview(row) {
  // The previous result handler stored a provider ID for a validated failed refund.
  // Its generic rejection handler always set a failure code.
  const recordedProviderFailure = row.refund_failure_code == null && typeof row.provider_refund_id === 'string'
    && row.provider_refund_id.length > 0 && row.provider_refund_id === row.provider_refund_id.trim()
  return row.failure_code === 'PAYMENT_AMOUNT_CURRENCY_MISMATCH'
    || (row.refund_status !== 'none' && row.captured_currency !== 'INR')
    || (row.refund_status === 'refund_failed'
      && !recordedProviderFailure
      && !['REFUND_DEFINITIVELY_FAILED', 'REFUND_DEFINITIVELY_REJECTED'].includes(row.refund_failure_code))
}
