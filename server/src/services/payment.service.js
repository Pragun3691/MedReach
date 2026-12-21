import { medicinePaymentService } from './medicine-payment.service.js'
import { createHash } from 'node:crypto'
import { appointmentRepository } from '../data-access/appointment.repository.js'
import { bookingRefundRequiresReview, PaymentDataError, paymentRepository } from '../data-access/payment.repository.js'
import { AppError } from '../errors/app-error.js'
import { sameBigintId, serializeLegacyBigintId } from '../lib/marketplace-ids.js'
import { bookingRefundRetryNeedsReview, definiteRefundFailure, definiteRefundRejection, uncertainRefundOutcome } from '../lib/refund-outcome.js'
import { defaultDeliveryProviders, sendBookingConfirmationEmailSafely } from './delivery-provider.js'
import { defaultPaymentProvider, isDefiniteRefundRejection, refundRequestError } from './razorpay.service.js'

function mapPayment(row) {
  const amountPaise = Number(row.amount_paise)
  const refundedPaise = Number(row.refunded_paise ?? 0)
  return {
    id: Number(row.id),
    appointmentId: row.appointment_id == null ? null : Number(row.appointment_id),
    slotId: Number(row.slot_id),
    doctorId: serializeLegacyBigintId(row.doctor_id),
    ...(row.patient_name ? { patientName: row.patient_name } : {}),
    ...(row.doctor_name ? { doctorName: row.doctor_name } : {}),
    ...(row.start_at ? { slotStartAt: row.start_at, slotEndAt: row.end_at } : {}),
    provider: row.provider,
    mode: row.mode,
    status: row.status,
    refundStatus: row.refund_status,
    ...(bookingRefundRequiresReview(row) || bookingRefundRetryNeedsReview(row) ? { refundReviewRequired: true } : {}),
    amountPaise,
    refundedPaise,
    outstandingRefundPaise: Math.max(0, amountPaise - refundedPaise),
    feeInr: Number(row.fee_snapshot_inr),
    currency: row.currency,
    razorpayOrderId: row.razorpay_order_id ?? null,
    razorpayPaymentId: row.razorpay_payment_id ?? null,
    razorpayRefundId: row.razorpay_refund_id ?? null,
    failureCode: row.failure_code ?? null,
    failureReason: row.failure_reason ?? null,
    refundFailureReason: [definiteRefundFailure, definiteRefundRejection, uncertainRefundOutcome].includes(row.refund_failure_reason)
      ? row.refund_failure_reason : null,
    reservationExpiresAt: row.reservation_expires_at,
    capturedAt: row.captured_at ?? null,
    refundRequestedAt: row.refund_requested_at ?? null,
    refundInitiatedAt: row.refund_initiated_at ?? null,
    refundedAt: row.refunded_at ?? null,
    createdAt: row.created_at,
  }
}

function handleDataError(error) {
  if (!(error instanceof PaymentDataError)) throw error
  if (error.code === 'SLOT_UNAVAILABLE') {
    throw new AppError(409, 'SLOT_UNAVAILABLE', 'This slot is no longer available.')
  }
  if (error.code === 'FREE_SLOT_NO_PAYMENT') {
    throw new AppError(409, 'FREE_SLOT_NO_PAYMENT', 'This consultation does not require payment.')
  }
  if (error.code === 'PAYMENT_NOT_FOUND') {
    throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.')
  }
  if (error.code === 'ADMIN_REQUIRED') {
    throw new AppError(403, 'ROLE_FORBIDDEN', 'An enabled Admin account is required.')
  }
  if (error.code === 'REFUND_NOT_ELIGIBLE') {
    throw new AppError(409, 'REFUND_NOT_ELIGIBLE', 'This payment is not eligible for a refund or a refund is already in progress.')
  }
  if (error.code === 'REFUND_REVIEW_REQUIRED') {
    throw new AppError(409, error.code, 'Refund requires manual reconciliation of capture or refund history.')
  }
  if (error.code === 'REFUND_DETAILS_MISMATCH') {
    throw new AppError(409, error.code, 'Refund details do not match the recorded payment.')
  }
  if (error.code === 'IDEMPOTENCY_CONFLICT' || error.code === 'PAYMENT_CONFLICT') {
    throw new AppError(409, error.code, 'This payment request conflicts with an existing record.')
  }
  throw error
}

function isProviderId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 100 && value === value.trim()
}

function isPositivePaise(value) {
  return Number.isSafeInteger(value) && value > 0
}

function webhookResponse(outcome) {
  if (outcome === 'UNMATCHED') {
    throw new AppError(503, 'WEBHOOK_PAYMENT_NOT_ASSOCIATED', 'Payment association is unavailable. Retry delivery.')
  }
  if (outcome === 'DUPLICATE') return { duplicate: true, handled: true }
  return null
}

export function createPaymentService({
  repository = paymentRepository,
  medicinePayments = repository === paymentRepository ? medicinePaymentService : null,
  provider = defaultPaymentProvider,
  appointments = appointmentRepository,
  emailProvider = defaultDeliveryProviders.emailProvider,
} = {}) {
  function orderResponse(row, config, patientName, doctorName) {
    const response = { payment: mapPayment(row), appointmentId: row.appointment_id == null ? null : Number(row.appointment_id) }
    if (config.enabled && row.status === 'checkout_started' && row.razorpay_order_id
        && new Date(row.reservation_expires_at).getTime() > Date.now()
        && (!row.start_at || new Date(row.start_at).getTime() > Date.now())) {
      response.checkout = {
        keyId: config.keyId,
        orderId: row.razorpay_order_id,
        amountPaise: Number(row.amount_paise),
        currency: row.currency,
        mode: 'test',
        patientName,
        doctorName,
      }
    }
    return response
  }

  function orderUncertain() {
    return new AppError(503, 'PAYMENT_ORDER_UNCERTAIN', 'Payment order could not be associated with checkout. Check the original attempt again.')
  }

  function recoveryResponse(row) {
    return { ...orderResponse(row, { enabled: false }), recoveryPaymentId: Number(row.id) }
  }

  async function persistCheckoutOrder(row, orderId) {
    try {
      // The write may have committed before the connection failed.
      const attached = await repository.attachOrder({ paymentId: row.id, razorpayOrderId: orderId }).catch(() => null)
      const persisted = attached ?? await repository.findByOrderId(orderId)
      if (persisted && sameBigintId(persisted.id, row.id)
          && persisted.razorpay_order_id === orderId) return persisted
    } catch {
      // A failed read-back leaves the order eligible for recovery.
    }
    await markUncertain(row)
    throw orderUncertain()
  }

  async function markUncertain(row) {
    await repository.markOrderUncertain({
      paymentId: row.id,
      failureCode: 'PAYMENT_ORDER_UNCERTAIN',
      failureReason: 'Provider order association could not be verified.',
    })
  }

  function orderMatches(row, order) {
    return isProviderId(order?.id) && isPositivePaise(order.amount)
      && order.amount === Number(row.amount_paise) && order.currency === row.currency
  }

  async function rejectOrderMismatch(row) {
    await repository.markOrderMismatchReconciliation({
      paymentId: row.id,
      code: 'PAYMENT_ORDER_MISMATCH',
      reason: 'Provider order did not match the expected identity, receipt, amount, or currency.',
    })
    throw new AppError(409, 'PAYMENT_ORDER_MISMATCH', 'Payment order details did not match the expected consultation fee.')
  }

  async function confirmCapture(row, paymentId, patientName) {
    let outcome
    try {
      outcome = await repository.confirmCapturedPayment({
        paymentId: row.id,
        razorpayPaymentId: paymentId,
        patientName,
      })
    } catch (error) {
      handleDataError(error)
    }

    if (outcome.outcome === 'RECONCILIATION_REQUIRED') {
      throw new AppError(
        409,
        'SLOT_UNAVAILABLE_REFUND_REQUIRED',
        'Payment was received and the slot is no longer available. Your payment has been recorded as refund required.',
      )
    }

    if (outcome.outcome === 'CONFIRMED' && outcome.appointmentId) {
      const appointmentRow = await appointments.findById(outcome.appointmentId).catch(() => null)
      await sendBookingConfirmationEmailSafely(emailProvider, appointmentRow)
    }

    return { payment: mapPayment(outcome.payment), appointmentId: Number(outcome.payment.appointment_id) }
  }

  async function recoverOrder(row, patientName, { includeCheckout = true, inspectRetry = false, resume = false } = {}) {
    const config = provider.getClientConfig()
    if (row.status === 'captured' && row.appointment_id) return orderResponse(row, config)
    if (row.status === 'reconciliation_required') return orderResponse(row, config)

    if (!row.razorpay_order_id && ['created', 'uncertain', 'expired', 'failed', 'cancelled_checkout'].includes(row.status)) {
      const receipt = `medreach_pay_${row.id}`
      const found = await provider.findOrderByReceipt(receipt)
      if (!found) {
        await markUncertain(row)
        throw orderUncertain()
      }
      if (found.receipt !== receipt || !orderMatches(row, found)) await rejectOrderMismatch(row)
      row = await persistCheckoutOrder(row, found.id)
      if (row.status === 'captured' || row.status === 'reconciliation_required') return orderResponse(row, config)
    }

    if (row.razorpay_order_id) {
      const candidates = await provider.fetchOrderPayments(row.razorpay_order_id)
      if (candidates.some(payment => !isProviderId(payment.id) || payment.orderId !== row.razorpay_order_id)) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Payment status requires reconciliation before checkout can continue.')
      }
      const captures = candidates.filter(payment => payment.status === 'captured')
      if (captures.length > 1) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Multiple captured payments require reconciliation.')
      }
      if (captures.length === 1) {
        const payment = captures[0]
        if (!isPositivePaise(payment.amount) || payment.amount !== Number(row.amount_paise) || payment.currency !== row.currency) {
          await repository.markOrderMismatchReconciliation({
            paymentId: row.id,
            razorpayPaymentId: payment.id,
            code: 'WEBHOOK_AMOUNT_CURRENCY_MISMATCH',
            reason: 'Recovered capture amount or currency did not match the expected order.',
          })
          throw new AppError(409, 'PAYMENT_AMOUNT_CURRENCY_MISMATCH', 'Recovered payment requires manual review.')
        }
        return confirmCapture(row, payment.id, patientName)
      }
      if (candidates.some(payment => payment.status !== 'failed')) {
        throw new AppError(503, 'PAYMENT_CAPTURE_UNCERTAIN', 'Payment has not reached a final status. Check the original attempt again.')
      }
      if (inspectRetry || resume) {
        const order = await provider.fetchOrder(row.razorpay_order_id)
        // An empty payment list alone cannot distinguish a dismissal from a delayed payment.
        const evidence = candidates.length === 0 ? 'unattempted' : 'failed'
        const expectedStatus = evidence === 'unattempted' ? 'created' : 'attempted'
        const canResume = config.enabled && orderMatches(row, order)
          && order.id === row.razorpay_order_id && order.status === expectedStatus
          && order.amountPaid === 0 && order.amountDue === order.amount
          && order.attempts === candidates.length
          && new Set(candidates.map(payment => payment.id)).size === candidates.length
        if (!canResume || (resume && resume !== evidence)) return orderResponse(row, { enabled: false })
        if (!resume) {
          return {
            ...orderResponse(row, { enabled: false }),
            checkoutRetry: evidence,
            reservationExpired: row.status === 'expired' || row.reservation_expired === true,
          }
        }

        try {
          const reservation = await repository.createSlotReservation({
            patientId: row.patient_id,
            slotId: row.slot_id,
            idempotencyKey: row.idempotency_key,
            resumePaymentId: row.id,
          })
          return orderResponse(reservation.payment, config, patientName, reservation.doctorName)
        } catch (error) {
          handleDataError(error)
        }
      }
    }
    return orderResponse(row, includeCheckout ? config : { enabled: false }, patientName)
  }

  return {
    getClientConfig() {
      return provider.getClientConfig()
    },

    async listMine(patientId) {
      const rows = await repository.listForPatient(patientId)
      return rows.map(mapPayment)
    },

    async getMine(patientId, paymentId) {
      const row = await repository.findByIdForPatient({ paymentId, patientId })
      if (!row) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.')
      }
      return mapPayment(row)
    },

    async createOrder({ patientId, patientName, slotId, idempotencyKey, paymentId, resume = false }) {
      const existing = paymentId
        ? await repository.findByIdForPatient({ patientId, paymentId })
        : idempotencyKey && await repository.findByIdempotencyKey({ patientId, idempotencyKey })
      if (existing) {
        if (!sameBigintId(existing.slot_id, slotId)) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used for a different slot.')
        }
        return recoverOrder(existing, patientName, { includeCheckout: !resume, resume })
      }
      if (resume) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.')

      // An attempt may outlive a browser session or its local storage.
      const prior = await repository.findUnresolvedForSlot({ patientId, slotId })
      if (prior) return recoveryResponse(prior)

      const config = provider.getClientConfig()
      if (!config.paymentRequired) {
        throw new AppError(409, 'PAYMENT_DISABLED', 'Online payment is currently disabled. Paid consultations cannot be booked.')
      }
      if (!config.enabled) {
        provider.assertConfigured?.()
        throw new AppError(503, 'PAYMENT_PROVIDER_UNAVAILABLE', 'Online payment is currently unavailable.')
      }

      let reservation
      try {
        reservation = await repository.createSlotReservation({ patientId, slotId, idempotencyKey })
      } catch (error) {
        // A concurrent request using this key may have committed while we were waiting.
        const concurrent = idempotencyKey && await repository.findByIdempotencyKey({ patientId, idempotencyKey })
        if (concurrent && sameBigintId(concurrent.slot_id, slotId)) return recoverOrder(concurrent, patientName)
        handleDataError(error)
      }
      if (reservation.recoveryRequired) return recoveryResponse(reservation.payment)
      if (reservation.reused) return recoverOrder(reservation.payment, patientName)

      const row = reservation.payment
      let order
      try {
        order = await provider.createOrder({
          amountPaise: Number(row.amount_paise),
          currency: row.currency,
          receipt: `medreach_pay_${row.id}`,
          notes: { paymentId: String(row.id) },
        })
      } catch {
        await markUncertain(row)
        return recoverOrder(row, patientName)
      }

      if (!orderMatches(row, order)) await rejectOrderMismatch(row)
      const attached = await persistCheckoutOrder(row, order.id)
      return orderResponse(attached, config, patientName, reservation.doctorName)
    },

    async reconcile({ patientId, patientName, idempotencyKey, paymentId, checkRetry }) {
      const row = paymentId
        ? await repository.findByIdForPatient({ patientId, paymentId })
        : await repository.findByIdempotencyKey({ patientId, idempotencyKey })
      if (!row) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.')
      return recoverOrder(row, patientName, { includeCheckout: false, inspectRetry: Boolean(idempotencyKey || checkRetry) })
    },

    async verifyAndConfirm({ patientId, patientName, razorpayOrderId, razorpayPaymentId, razorpaySignature }) {
      const paymentRow = await repository.findByOrderId(razorpayOrderId)
      if (!paymentRow || !sameBigintId(paymentRow.patient_id, patientId)) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment order not found.')
      }

      if (paymentRow.status === 'captured' && paymentRow.appointment_id) {
        if (paymentRow.razorpay_payment_id && paymentRow.razorpay_payment_id !== razorpayPaymentId) {
          throw new AppError(409, 'PAYMENT_CONFLICT', 'Order is already verified with a different payment.')
        }
        const existingAppointment = await appointments.findById(paymentRow.appointment_id)
        return {
          payment: mapPayment(paymentRow),
          appointmentId: Number(paymentRow.appointment_id),
          appointment: existingAppointment ? { id: Number(existingAppointment.id), status: existingAppointment.status } : null,
        }
      }

      const sigValid = provider.verifyCheckoutSignature({
        orderId: razorpayOrderId,
        paymentId: razorpayPaymentId,
        signature: razorpaySignature,
      })
      if (!sigValid) {
        throw new AppError(400, 'PAYMENT_SIGNATURE_INVALID', 'Payment signature could not be verified.')
      }

      const authoritative = await provider.fetchPayment(razorpayPaymentId)
      if (authoritative?.id !== razorpayPaymentId || authoritative.orderId !== razorpayOrderId) {
        throw new AppError(409, 'PAYMENT_ORDER_MISMATCH', 'Payment does not belong to this order.')
      }
      if (!isPositivePaise(authoritative.amount) || authoritative.amount !== Number(paymentRow.amount_paise)) {
        throw new AppError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Verified payment amount does not match the consultation fee.')
      }
      if (authoritative.currency !== paymentRow.currency) {
        throw new AppError(409, 'PAYMENT_CURRENCY_MISMATCH', 'Verified payment currency does not match INR.')
      }
      if (authoritative.status !== 'captured') {
        throw new AppError(409, 'PAYMENT_NOT_CAPTURED', 'Payment has not been captured yet. Please wait or retry.')
      }

      return confirmCapture(paymentRow, razorpayPaymentId, patientName)
    },

    async cancelCheckout({ patientId, paymentId }) {
      const existing = await repository.findByIdForPatient({ paymentId, patientId })
      if (!existing) {
        throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.')
      }
      if (existing.status === 'captured') {
        throw new AppError(409, 'PAYMENT_ALREADY_CAPTURED', 'Payment is already completed and cannot be cancelled as checkout.')
      }
      const updated = await repository.cancelCheckout({ paymentId, patientId })
      return { payment: mapPayment(updated ?? existing) }
    },

    async handleWebhook({ rawBodyBuffer, signature, eventIdHeader }) {
      if (!provider.verifyWebhookSignature({ rawBodyBuffer, signature })) {
        throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Invalid webhook signature.')
      }

      let payload
      try {
        payload = JSON.parse(rawBodyBuffer.toString('utf8'))
      } catch {
        throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Invalid webhook JSON payload.')
      }

      const eventType = typeof payload?.event === 'string' ? payload.event : ''
      if (!eventType) {
        throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Missing webhook event type.')
      }

      const paymentEntity = payload?.payload?.payment?.entity ?? null
      const refundEntity = payload?.payload?.refund?.entity ?? null
      const orderId = paymentEntity?.order_id ?? null
      const razorpayPaymentId = eventType === 'refund.processed'
        ? refundEntity?.payment_id ?? null
        : paymentEntity?.id ?? null

      const eventId = (typeof eventIdHeader === 'string' && eventIdHeader.trim())
        || createHash('sha256').update(rawBodyBuffer).digest('hex')

      const medicineResult = await medicinePayments?.routeWebhook(payload, eventId)
      if (medicineResult) return medicineResult
      const webhook = {
        eventId,
        eventType,
        orderId,
        paymentId: razorpayPaymentId,
      }

      if (eventType === 'payment.captured') {
        if (!isProviderId(orderId) || !isProviderId(paymentEntity?.id)
            || paymentEntity.status !== 'captured' || !isPositivePaise(paymentEntity.amount)
            || typeof paymentEntity.currency !== 'string' || !/^[A-Z]{3}$/.test(paymentEntity.currency)) {
          throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Invalid captured payment details.')
        }

        const outcome = await repository.confirmCapturedPayment({
          razorpayPaymentId,
          webhook: { ...webhook, amount: paymentEntity.amount, currency: paymentEntity.currency },
        })
        const response = webhookResponse(outcome.outcome)
        if (response) return response
        if (outcome.outcome === 'RECONCILIATION_REQUIRED') return { reconciliationRequired: true, handled: true }
        if (outcome.outcome === 'CONFIRMED' && outcome.appointmentId) {
          const appointmentRow = await appointments.findById(outcome.appointmentId).catch(() => null)
          await sendBookingConfirmationEmailSafely(emailProvider, appointmentRow)
        }
        return { confirmed: true, handled: true }
      }

      if (eventType === 'payment.failed' && isProviderId(orderId)) {
        const outcome = await repository.markWebhookFailed({
          webhook,
          failureCode: paymentEntity?.error_code ?? 'PAYMENT_FAILED',
          failureReason: paymentEntity?.error_description ?? 'Payment failed at provider.',
        })
        return webhookResponse(outcome.outcome) ?? { failedRecorded: true, handled: true }
      }

      if (eventType === 'refund.processed') {
        if (!isProviderId(razorpayPaymentId) || !isProviderId(refundEntity?.id)
            || !isPositivePaise(refundEntity.amount) || refundEntity.currency !== 'INR'
            || refundEntity.status !== 'processed') {
          throw new AppError(400, 'WEBHOOK_PAYLOAD_INVALID', 'Invalid processed refund details.')
        }
        try {
          const outcome = await repository.markRefundProcessed({
            webhook,
            refund: {
              id: refundEntity.id, paymentId: razorpayPaymentId, amount: refundEntity.amount,
              currency: refundEntity.currency, status: refundEntity.status,
            },
          })
          return webhookResponse(outcome.outcome) ?? { refundRecorded: true, handled: true }
        } catch (error) {
          handleDataError(error)
        }
      }

      return { ignored: true, handled: true }
    },

    async listAdminRefunds({ status } = {}) {
      const rows = await repository.listAdminRefunds({ status })
      return rows.map(row => ({
        ...mapPayment(row),
        pendingRefundId: row.refund_attempt_provider_id ?? null,
      }))
    },

    async issueAdminRefund({ paymentId, adminId }) {
      let locked
      try {
        locked = await repository.beginAdminRefund({ paymentId, adminId })
      } catch (error) {
        handleDataError(error)
      }

      const refundablePaise = Math.max(0, Number(locked.amount_paise) - Number(locked.refunded_paise ?? 0))
      try {
        const refund = await provider.createRefund({
          paymentId: locked.razorpay_payment_id,
          amountPaise: refundablePaise,
          notes: { paymentId: String(paymentId) },
        })
        if (!isProviderId(refund?.id) || refund.paymentId !== locked.razorpay_payment_id
            || !isPositivePaise(refund.amount) || refund.amount > refundablePaise
            || refund.currency !== locked.currency || refund.currency !== 'INR'
            || !['pending', 'processed', 'failed'].includes(refund.status)) {
          throw new AppError(503, 'REFUND_DETAILS_MISMATCH', 'Provider refund details require reconciliation.')
        }
        const updated = await repository.completeAdminRefund({
          paymentId,
          attemptId: locked.refund_attempt_id,
          refund,
        })
        return { payment: mapPayment(updated) }
      } catch (error) {
        const uncertain = !isDefiniteRefundRejection(error)
        const safeError = refundRequestError(uncertain)
        await repository.failAdminRefund({
          paymentId,
          attemptId: locked.refund_attempt_id,
          reason: safeError.message,
          uncertain,
        })
        throw safeError
      }
    },
  }
}

export const paymentService = createPaymentService()
