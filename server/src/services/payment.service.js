import { medicinePaymentService } from './medicine-payment.service.js'
import { createHash } from 'node:crypto'
import { appointmentRepository } from '../data-access/appointment.repository.js'
import { PaymentDataError, paymentRepository } from '../data-access/payment.repository.js'
import { AppError } from '../errors/app-error.js'
import { sameBigintId, serializeLegacyBigintId } from '../lib/marketplace-ids.js'
import { defaultDeliveryProviders, sendBookingConfirmationEmailSafely } from './delivery-provider.js'
import { defaultPaymentProvider } from './razorpay.service.js'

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
    refundFailureReason: row.refund_failure_reason ?? null,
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
  if (error.code === 'IDEMPOTENCY_CONFLICT' || error.code === 'PAYMENT_CONFLICT') {
    throw new AppError(409, error.code, 'This payment request conflicts with an existing record.')
  }
  throw error
}

export function createPaymentService({
  repository = paymentRepository,
  medicinePayments = repository === paymentRepository ? medicinePaymentService : null,
  provider = defaultPaymentProvider,
  appointments = appointmentRepository,
  emailProvider = defaultDeliveryProviders.emailProvider,
} = {}) {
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

    async createOrder({ patientId, patientName, slotId, idempotencyKey }) {
      const config = provider.getClientConfig()
      if (!config.paymentRequired) {
        throw new AppError(409, 'PAYMENT_DISABLED', 'Online payment is currently disabled. Paid consultations cannot be booked.')
      }
      if (!config.enabled) {
        // Trigger explicit provider check (surfaces live-mode rejection or unavailable cleanly).
        await provider.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'check' })
      }

      async function reconcileUncertainOrder(paymentRow) {
        const receipt = `medreach_pay_${paymentRow.id}`
        let foundOrder = null
        try {
          if (typeof provider.findOrderByReceipt === 'function') {
            foundOrder = await provider.findOrderByReceipt(receipt)
          }
        } catch {
          await repository.markOrderUncertain({
            paymentId: paymentRow.id,
            failureCode: 'PAYMENT_ORDER_UNCERTAIN',
            failureReason: 'Order creation timed out and reconciliation could not reach the payment provider.',
          })
          throw new AppError(
            503,
            'PAYMENT_ORDER_UNCERTAIN',
            'Payment order status could not be confirmed due to a provider timeout. Please retry shortly.',
          )
        }

        if (foundOrder?.id) {
          const receiptMatches = foundOrder.receipt == null || foundOrder.receipt === receipt
          const amountMatches = Number(foundOrder.amount) === Number(paymentRow.amount_paise)
          const currencyMatches = foundOrder.currency === paymentRow.currency
          if (!receiptMatches || !amountMatches || !currencyMatches) {
            await repository.markOrderMismatchReconciliation({
              paymentId: paymentRow.id,
              code: 'PAYMENT_ORDER_MISMATCH',
              reason: 'Reconciled provider order did not match expected receipt, amount, or currency.',
            })
            throw new AppError(409, 'PAYMENT_ORDER_MISMATCH', 'Payment order details did not match the expected consultation fee.')
          }
          const attached = await repository.attachOrder({
            paymentId: paymentRow.id,
            razorpayOrderId: foundOrder.id,
          })
          return {
            payment: mapPayment(attached ?? { ...paymentRow, razorpay_order_id: foundOrder.id, status: 'checkout_started' }),
            checkout: {
              keyId: config.keyId,
              orderId: foundOrder.id,
              amountPaise: Number(paymentRow.amount_paise),
              currency: paymentRow.currency,
              mode: 'test',
              patientName,
            },
          }
        }

        await repository.markOrderCreationFailed({
          paymentId: paymentRow.id,
          failureCode: 'PROVIDER_ORDER_FAILED',
          failureReason: 'Order was not created at the payment provider.',
        })
        return null
      }

      if (idempotencyKey) {
        const existing = await repository.findByIdempotencyKey({ patientId, idempotencyKey })
        if (existing) {
          if (Number(existing.slot_id) !== Number(slotId)) {
            throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used for a different slot.')
          }
          if (
            existing.status === 'captured'
            || (['created', 'checkout_started'].includes(existing.status)
              && new Date(existing.reservation_expires_at).getTime() > Date.now()
              && existing.razorpay_order_id)
          ) {
            return {
              payment: mapPayment(existing),
              checkout: {
                keyId: config.keyId,
                orderId: existing.razorpay_order_id,
                amountPaise: Number(existing.amount_paise),
                currency: existing.currency,
                mode: 'test',
              },
            }
          }
          if (existing.status === 'uncertain' && new Date(existing.reservation_expires_at).getTime() > Date.now()) {
            const reconciled = await reconcileUncertainOrder(existing)
            if (reconciled) return reconciled
          }
        }
      }

      let reservation
      try {
        reservation = await repository.createSlotReservation({ patientId, slotId, idempotencyKey })
      } catch (error) {
        handleDataError(error)
      }

      if (reservation.reused) {
        return {
          payment: mapPayment(reservation.payment),
          checkout: {
            keyId: config.keyId,
            orderId: reservation.payment.razorpay_order_id,
            amountPaise: Number(reservation.payment.amount_paise),
            currency: reservation.payment.currency,
            mode: 'test',
          },
        }
      }
      if (reservation.uncertain) {
        const reconciled = await reconcileUncertainOrder(reservation.payment)
        if (reconciled) return reconciled
      }

      const paymentRow = reservation.payment
      let order
      try {
        order = await provider.createOrder({
          amountPaise: Number(paymentRow.amount_paise),
          currency: paymentRow.currency,
          receipt: `medreach_pay_${paymentRow.id}`,
          notes: {
            paymentId: String(paymentRow.id),
            patientId: String(patientId),
            doctorId: String(paymentRow.doctor_id),
            slotId: String(paymentRow.slot_id),
          },
        })
      } catch (error) {
        const reconciled = await reconcileUncertainOrder(paymentRow)
        if (reconciled) return reconciled
        throw error
      }

      const updated = await repository.attachOrder({
        paymentId: paymentRow.id,
        razorpayOrderId: order.id,
      })

      return {
        payment: mapPayment(updated ?? { ...paymentRow, razorpay_order_id: order.id, status: 'checkout_started' }),
        checkout: {
          keyId: config.keyId,
          orderId: order.id,
          amountPaise: Number(paymentRow.amount_paise),
          currency: paymentRow.currency,
          mode: 'test',
          doctorName: reservation.doctorName,
          patientName,
        },
      }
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
      if (authoritative.orderId !== razorpayOrderId) {
        throw new AppError(409, 'PAYMENT_ORDER_MISMATCH', 'Payment does not belong to this order.')
      }
      if (authoritative.amount !== Number(paymentRow.amount_paise)) {
        throw new AppError(409, 'PAYMENT_AMOUNT_MISMATCH', 'Verified payment amount does not match the consultation fee.')
      }
      if (authoritative.currency !== paymentRow.currency) {
        throw new AppError(409, 'PAYMENT_CURRENCY_MISMATCH', 'Verified payment currency does not match INR.')
      }
      if (authoritative.status !== 'captured') {
        throw new AppError(409, 'PAYMENT_NOT_CAPTURED', 'Payment has not been captured yet. Please wait or retry.')
      }

      let outcome
      try {
        outcome = await repository.confirmCapturedPayment({
          paymentId: paymentRow.id,
          razorpayPaymentId,
          patientName,
        })
      } catch (error) {
        handleDataError(error)
      }

      if (outcome.outcome === 'RECONCILIATION_REQUIRED') {
        throw new AppError(
          409,
          'SLOT_UNAVAILABLE_REFUND_REQUIRED',
          'Payment was received after the slot reservation expired and the slot is no longer available. Your payment has been recorded as refund required.',
        )
      }

      if (outcome.outcome === 'CONFIRMED' && outcome.appointmentId) {
        const appointmentRow = await appointments.findById(outcome.appointmentId).catch(() => null)
        await sendBookingConfirmationEmailSafely(emailProvider, appointmentRow)
      }

      return {
        payment: mapPayment(outcome.payment),
        appointmentId: Number(outcome.payment.appointment_id),
      }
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
      const razorpayPaymentId = paymentEntity?.id ?? refundEntity?.payment_id ?? null

      const eventId = (typeof eventIdHeader === 'string' && eventIdHeader.trim())
        || createHash('sha256').update(rawBodyBuffer).digest('hex')

      const medicineResult = await medicinePayments?.routeWebhook(payload,eventId)
      if(medicineResult)return medicineResult
      const isNew = await repository.recordWebhookEvent({
        eventId,
        eventType,
        orderId,
        paymentId: razorpayPaymentId,
      })
      if (!isNew) {
        return { duplicate: true, handled: true }
      }

      if (eventType === 'payment.captured' && orderId && razorpayPaymentId) {
        const paymentRow = await repository.findByOrderId(orderId)
        if (!paymentRow) return { ignored: true, handled: true }

        if (
          Number(paymentEntity.amount) !== Number(paymentRow.amount_paise)
          || paymentEntity.currency !== paymentRow.currency
        ) {
          await repository.markOrderMismatchReconciliation({
            paymentId: paymentRow.id,
            razorpayPaymentId,
            code: 'WEBHOOK_AMOUNT_CURRENCY_MISMATCH',
            reason: 'Webhook payment amount or currency did not match expected order.',
          })
          return { reconciliationRequired: true, handled: true }
        }

        const outcome = await repository.confirmCapturedPayment({
          paymentId: paymentRow.id,
          razorpayPaymentId,
        })
        if (outcome?.outcome === 'CONFIRMED' && outcome.appointmentId) {
          const appointmentRow = await appointments.findById(outcome.appointmentId).catch(() => null)
          await sendBookingConfirmationEmailSafely(emailProvider, appointmentRow)
        }
        return { confirmed: true, handled: true }
      }

      if (eventType === 'payment.failed' && orderId) {
        await repository.markWebhookFailed({
          orderId,
          paymentId: razorpayPaymentId,
          failureCode: paymentEntity?.error_code ?? 'PAYMENT_FAILED',
          failureReason: paymentEntity?.error_description ?? 'Payment failed at provider.',
        })
        return { failedRecorded: true, handled: true }
      }

      if (eventType === 'refund.processed' && razorpayPaymentId) {
        await repository.markRefundProcessed({
          razorpayPaymentId,
          refundId: refundEntity?.id ?? null,
          refundedPaise: refundEntity?.amount != null ? Number(refundEntity.amount) : null,
        })
        return { refundRecorded: true, handled: true }
      }

      return { ignored: true, handled: true }
    },

    async listAdminRefunds({ status } = {}) {
      const rows = await repository.listAdminRefunds({ status })
      return rows.map(mapPayment)
    },

    async issueAdminRefund({ paymentId, adminId }) {
      let locked
      try {
        locked = await repository.beginAdminRefund({ paymentId, adminId })
      } catch (error) {
        handleDataError(error)
      }

      const refundablePaise = Math.max(0, Number(locked.amount_paise) - Number(locked.refunded_paise ?? 0))
      const idempotencyKey = `medreach_refund_${paymentId}_${Number(locked.refunded_paise ?? 0)}`
      try {
        const refund = await provider.createRefund({
          paymentId: locked.razorpay_payment_id,
          amountPaise: refundablePaise,
          idempotencyKey,
          notes: {
            paymentId: String(paymentId),
            adminId: String(adminId),
          },
        })
        const updated = await repository.completeAdminRefund({
          paymentId,
          razorpayRefundId: refund.id,
          providerStatus: refund.status,
          refundedPaise: refund.amount,
        })
        return { payment: mapPayment(updated) }
      } catch (error) {
        const uncertain = error?.status === 503
        await repository.failAdminRefund({
          paymentId,
          reason: error?.message ?? 'Refund request failed.',
          uncertain,
        })
        throw error
      }
    },
  }
}

export const paymentService = createPaymentService()
