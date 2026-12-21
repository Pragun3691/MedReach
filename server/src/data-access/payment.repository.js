import { randomUUID } from 'node:crypto'
import { getPool } from '../db/pool.js'
import { isNonLoginDemoAccount } from '../security/demo-accounts.js'
import { activeAvailabilityExceptionExistsSql } from './availability-exception-predicate.js'
import { heldBookingPayment, readSlotOccupancy } from './booking-reservation.js'
import { sameBigintId } from '../lib/marketplace-ids.js'
import { bookingRefundRetryNeedsReview, definiteRefundFailure } from '../lib/refund-outcome.js'

const slotExceptionSql = activeAvailabilityExceptionExistsSql({
  doctorId: 'ab.doctor_id',
  startAt: 's.start_at',
  endAt: 's.end_at',
})

export class PaymentDataError extends Error {
  constructor(code) {
    super(code)
    this.name = 'PaymentDataError'
    this.code = code
  }
}

async function withTransaction(databaseProvider, work) {
  const client = await databaseProvider().connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    if (
      error?.code === '23505'
      && ['booking_payments_active_slot_unique', 'booking_payments_held_slot_unique', 'appointments_booked_slot_unique'].includes(error.constraint)
    ) {
      throw new PaymentDataError('SLOT_UNAVAILABLE')
    }
    if (error?.code === '23505' && error.constraint === 'booking_payments_patient_idempotency_unique') {
      throw new PaymentDataError('IDEMPOTENCY_CONFLICT')
    }
    throw error
  } finally {
    client.release()
  }
}

async function recordWebhookEvent(client, { eventId, eventType, orderId, paymentId }) {
  const result = await client.query(
    `INSERT INTO payment_webhook_events (event_id, event_type, razorpay_order_id, razorpay_payment_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (event_id) DO NOTHING
     RETURNING id`,
    [eventId, eventType, orderId ?? null, paymentId ?? null],
  )
  return result.rows.length > 0
}

async function withWebhookPayment(databaseProvider, webhook, work) {
  return withTransaction(databaseProvider, async client => {
    const result = webhook.eventType === 'refund.processed'
      ? await client.query('SELECT id FROM booking_payments WHERE razorpay_payment_id = $1 FOR UPDATE', [webhook.paymentId])
      : await client.query('SELECT id FROM booking_payments WHERE razorpay_order_id = $1 FOR UPDATE', [webhook.orderId])
    const payment = result.rows[0]
    if (!payment) return { outcome: 'UNMATCHED' }
    if (!await recordWebhookEvent(client, webhook)) return { outcome: 'DUPLICATE' }
    return work(client, payment.id)
  })
}

async function reconcileOrderMismatch(client, { paymentId, razorpayPaymentId, code, reason }) {
  const result = await client.query(
    `UPDATE booking_payments
     SET status = 'reconciliation_required',
         refund_status = 'refund_required',
         razorpay_payment_id = COALESCE($2, razorpay_payment_id),
         refund_requested_at = COALESCE(refund_requested_at, current_timestamp),
         failure_code = $3,
         failure_reason = $4,
         updated_at = current_timestamp
     WHERE id = $1 AND status NOT IN ('captured', 'reconciliation_required')
     RETURNING *`,
    [paymentId, razorpayPaymentId ?? null, code, reason],
  )
  return result.rows[0] ?? null
}

export function bookingRefundRequiresReview(row) {
  return row.refund_legacy_review_required
    || ['WEBHOOK_AMOUNT_CURRENCY_MISMATCH', 'PAYMENT_ORDER_MISMATCH'].includes(row.failure_code)
}

async function applyRefundResult(client, row, refund, attemptId = null) {
  if (refund.paymentId !== row.razorpay_payment_id || refund.currency !== row.currency
      || refund.currency !== 'INR' || !Number.isSafeInteger(refund.amount) || refund.amount <= 0
      || typeof refund.id !== 'string' || refund.id.length === 0 || refund.id.length > 100
      || !['processed', 'pending', 'failed'].includes(refund.status)) {
    throw new PaymentDataError('REFUND_DETAILS_MISMATCH')
  }

  const currentAttempt = row.refund_status === 'refund_pending' && attemptId && row.refund_attempt_id === attemptId
  if (currentAttempt && row.refund_attempt_provider_id && row.refund_attempt_provider_id !== refund.id) {
    throw new PaymentDataError('REFUND_DETAILS_MISMATCH')
  }
  const prior = (await client.query(
    'SELECT booking_payment_id, amount_paise, currency FROM booking_processed_refunds WHERE provider_refund_id = $1',
    [refund.id],
  )).rows[0]
  if (prior && (String(prior.booking_payment_id) !== String(row.id)
      || Number(prior.amount_paise) !== refund.amount || prior.currency !== refund.currency)) {
    throw new PaymentDataError('REFUND_DETAILS_MISMATCH')
  }
  if (bookingRefundRequiresReview(row)) throw new PaymentDataError('REFUND_REVIEW_REQUIRED')
  if (row.refund_status === 'none') throw new PaymentDataError('REFUND_NOT_ELIGIBLE')
  if (prior && !currentAttempt) return row
  if (refund.status !== 'processed' && !currentAttempt) return row

  const amountPaise = Number(row.amount_paise)
  const refundedPaise = Number(row.refunded_paise)
  if (!prior && refund.amount > amountPaise - refundedPaise) {
    // Old fully refunded rows may have only the final provider ID. A replay cannot count again.
    if (row.refund_status === 'refunded' && row.razorpay_refund_id === refund.id) return row
    throw new PaymentDataError('REFUND_DETAILS_MISMATCH')
  }

  if (refund.status !== 'processed' && !prior) {
    const pending = refund.status === 'pending'
    return (await client.query(
      `UPDATE booking_payments SET refund_status = $2, refund_attempt_id = $3,
         refund_attempt_provider_id = $4, refund_failure_reason = $5, updated_at = clock_timestamp()
       WHERE id = $1 RETURNING *`,
      [row.id, pending ? 'refund_pending' : 'refund_failed', pending ? attemptId : null,
        pending ? refund.id : null, pending ? null : definiteRefundFailure],
    )).rows[0]
  }

  if (!prior) {
    const inserted = await client.query(
      `INSERT INTO booking_processed_refunds (provider_refund_id, booking_payment_id, amount_paise, currency)
       VALUES ($1, $2, $3, $4) ON CONFLICT (provider_refund_id) DO NOTHING RETURNING provider_refund_id`,
      [refund.id, row.id, refund.amount, refund.currency],
    )
    if (inserted.rows.length === 0) throw new PaymentDataError('REFUND_DETAILS_MISMATCH')
  }

  const total = refundedPaise + (prior ? 0 : refund.amount)
  const complete = total === amountPaise
  const matchesPendingId = row.refund_attempt_provider_id === refund.id
  const keepPending = row.refund_status === 'refund_pending' && !complete
    && !currentAttempt && !matchesPendingId

  return (await client.query(
    `UPDATE booking_payments SET refunded_paise = $2, refund_status = $3,
       razorpay_refund_id = $4, refund_attempt_id = $5, refund_attempt_provider_id = $6,
       refund_failure_reason = NULL, refunded_at = COALESCE(refunded_at, clock_timestamp()),
       updated_at = clock_timestamp()
     WHERE id = $1 RETURNING *`,
    [row.id, total, complete ? 'refunded' : keepPending ? 'refund_pending' : 'partially_refunded',
      prior ? row.razorpay_refund_id : refund.id, keepPending ? row.refund_attempt_id : null,
      keepPending ? row.refund_attempt_provider_id : null],
  )).rows[0]
}

async function findUnresolvedForSlot(queryable, { patientId, slotId }) {
  const { rows: [row] } = await queryable.query(
    `SELECT * FROM booking_payments
     WHERE patient_id = $1 AND slot_id = $2 AND appointment_id IS NULL
       AND refund_status <> 'refunded'
     ORDER BY id DESC LIMIT 1`,
    [patientId, slotId],
  )
  return row ?? null
}

export function createPaymentRepository(databaseProvider = getPool) {
  return {
    async findByIdempotencyKey({ patientId, idempotencyKey }) {
      const result = await databaseProvider().query(
        `SELECT bp.*, s.start_at, s.end_at,
           bp.reservation_expires_at <= clock_timestamp() AS reservation_expired
         FROM booking_payments bp JOIN slots s ON s.id = bp.slot_id
         WHERE bp.patient_id = $1 AND bp.idempotency_key = $2`,
        [patientId, idempotencyKey],
      )
      return result.rows[0] ?? null
    },

    async findByOrderId(orderId) {
      const result = await databaseProvider().query(
        'SELECT * FROM booking_payments WHERE razorpay_order_id = $1',
        [orderId],
      )
      return result.rows[0] ?? null
    },

    async findUnresolvedForSlot({ patientId, slotId }) {
      return findUnresolvedForSlot(databaseProvider(), { patientId, slotId })
    },

    async findByIdForPatient({ paymentId, patientId }) {
      const result = await databaseProvider().query(
        `SELECT bp.*, d.full_name AS doctor_name, s.start_at, s.end_at,
           bp.reservation_expires_at <= clock_timestamp() AS reservation_expired
         FROM booking_payments bp
         JOIN users d ON d.id = bp.doctor_id
         JOIN slots s ON s.id = bp.slot_id
         WHERE bp.id = $1 AND bp.patient_id = $2`,
        [paymentId, patientId],
      )
      return result.rows[0] ?? null
    },

    async listForPatient(patientId) {
      const result = await databaseProvider().query(
        `SELECT bp.*, d.full_name AS doctor_name, s.start_at, s.end_at
         FROM booking_payments bp
         JOIN users d ON d.id = bp.doctor_id
         JOIN slots s ON s.id = bp.slot_id
         WHERE bp.patient_id = $1
         ORDER BY bp.created_at DESC, bp.id DESC`,
        [patientId],
      )
      return result.rows
    },

    async createSlotReservation({ patientId, slotId, idempotencyKey, reservationMinutes = 10, resumePaymentId }) {
      return withTransaction(databaseProvider, async client => {
        const doctorRes = await client.query(
          `SELECT ab.doctor_id
           FROM slots s
           JOIN availability_blocks ab ON ab.id = s.availability_block_id
           WHERE s.id = $1`,
          [slotId],
        )
        const doctorId = doctorRes.rows[0]?.doctor_id
        if (!doctorId) throw new PaymentDataError('SLOT_UNAVAILABLE')

        await client.query(
          `SELECT pg_advisory_xact_lock_shared(
             hashtextextended('medreach:doctor-availability:' || $1::text, 0)
           )`,
          [doctorId],
        )

        // Expire any stale reservations on this slot before checking availability.
        await client.query(
          `UPDATE booking_payments
           SET status = 'expired',
               updated_at = current_timestamp
           WHERE slot_id = $1
             AND status IN ('created', 'checkout_started', 'uncertain')
             AND reservation_expires_at <= clock_timestamp()`,
          [slotId],
        )

        // Lock the original payment before the slot, using the same order as capture.
        const resumeRow = resumePaymentId && (await client.query(
          `SELECT * FROM booking_payments WHERE id = $1 AND patient_id = $2
             AND slot_id = $3 AND idempotency_key IS NOT DISTINCT FROM $4 FOR UPDATE`,
          [resumePaymentId, patientId, slotId, idempotencyKey ?? null],
        )).rows[0]
        if (resumePaymentId) {
          if (!resumeRow) throw new PaymentDataError('PAYMENT_NOT_FOUND')
          if (['captured', 'reconciliation_required'].includes(resumeRow.status)) return { payment: resumeRow }
          if (!resumeRow.razorpay_order_id || !['checkout_started', 'failed', 'cancelled_checkout', 'expired'].includes(resumeRow.status)) {
            throw new PaymentDataError('PAYMENT_CONFLICT')
          }
        }

        // If the same patient already holds an active reservation, keep its attempt key.
        const existingActive = await client.query(
          `SELECT * FROM booking_payments
           WHERE slot_id = $1
             AND patient_id = $2
           AND ${heldBookingPayment}
           FOR UPDATE`,
          [slotId, patientId],
        )
        const ownHold = existingActive.rows[0]
        if (ownHold && ownHold.idempotency_key !== (idempotencyKey ?? null)) {
          throw new PaymentDataError('PAYMENT_CONFLICT')
        }

        const slotResult = await client.query(
          `SELECT
             s.id,
             s.start_at,
             s.end_at,
             s.is_active,
             ab.doctor_id,
             ab.effective_fee,
             dp.default_fee,
             doctor_user.full_name AS doctor_name,
             doctor_user.email AS doctor_email,
             doctor_user.is_enabled AS doctor_is_enabled,
             verification.status AS verification_status,
             ${slotExceptionSql} AS is_exception_blocked
           FROM slots s
           JOIN availability_blocks ab ON ab.id = s.availability_block_id
           JOIN doctor_profiles dp ON dp.user_id = ab.doctor_id
           JOIN users doctor_user ON doctor_user.id = dp.user_id
           JOIN doctor_verifications verification ON verification.doctor_id = dp.user_id
           WHERE s.id = $1
           FOR UPDATE OF s, ab, dp, doctor_user, verification`,
          [slotId],
        )

        const slot = slotResult.rows[0]
        const occupancy = slot && await readSlotOccupancy(client, slot.id, ownHold?.id)
        if (
          !slot
          || !slot.is_active
          || !occupancy.is_future
          || !slot.doctor_is_enabled
          || isNonLoginDemoAccount(slot.doctor_email)
          || slot.verification_status !== 'approved'
          || occupancy.is_booked
          || occupancy.is_reserved
          || slot.is_exception_blocked
        ) {
          throw new PaymentDataError('SLOT_UNAVAILABLE')
        }
        if (ownHold) return { reused: true, payment: ownHold, doctorName: slot.doctor_name }

        const feeSnapshot = slot.effective_fee ?? slot.default_fee
        const amountPaise = feeSnapshot == null ? 0 : Math.round(Number(feeSnapshot) * 100)
        if (amountPaise <= 0) {
          throw new PaymentDataError('FREE_SLOT_NO_PAYMENT')
        }

        if (resumeRow) {
          if (!sameBigintId(resumeRow.doctor_id, slot.doctor_id) || Number(resumeRow.amount_paise) !== amountPaise) {
            throw new PaymentDataError('SLOT_UNAVAILABLE')
          }
          const renewed = (await client.query(
            `UPDATE booking_payments SET status = 'checkout_started',
               reservation_expires_at = LEAST($2::timestamptz, clock_timestamp() + make_interval(mins => $3)),
               failure_code = NULL, failure_reason = NULL, updated_at = clock_timestamp()
             WHERE id = $1 RETURNING *`,
            [resumeRow.id, slot.start_at, reservationMinutes],
          )).rows[0]
          return { payment: renewed, doctorName: slot.doctor_name }
        }

        // A prior attempt could have committed while this transaction waited on the slot.
        const prior = await findUnresolvedForSlot(client, { patientId, slotId })
        if (prior) return { recoveryRequired: true, payment: prior }

        const inserted = await client.query(
          `INSERT INTO booking_payments (
             patient_id, doctor_id, slot_id, idempotency_key, amount_paise, fee_snapshot_inr,
             currency, status, reservation_expires_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, 'INR', 'created',
             LEAST($8::timestamptz, clock_timestamp() + make_interval(mins => $7))
           )
           RETURNING *`,
          [patientId, slot.doctor_id, slot.id, idempotencyKey ?? null, amountPaise, feeSnapshot, reservationMinutes, slot.start_at],
        )

        return { reused: false, payment: inserted.rows[0], doctorName: slot.doctor_name }
      })
    },

    async attachOrder({ paymentId, razorpayOrderId }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET razorpay_order_id = $2,
             status = CASE
               WHEN status IN ('failed', 'cancelled_checkout') THEN status
               WHEN status = 'expired' OR reservation_expires_at <= clock_timestamp() THEN 'expired'
               ELSE 'checkout_started'
             END,
             failure_code = NULL,
             failure_reason = NULL,
             updated_at = current_timestamp
         WHERE id = $1 AND status IN ('created', 'uncertain', 'expired', 'failed', 'cancelled_checkout')
           AND razorpay_order_id IS NULL
         RETURNING *`,
        [paymentId, razorpayOrderId],
      )
      return result.rows[0] ?? null
    },

    async markOrderUncertain({ paymentId, failureCode, failureReason }) {
      await databaseProvider().query(
        `UPDATE booking_payments
         SET status = 'uncertain',
             failure_code = $2,
             failure_reason = $3,
             updated_at = current_timestamp
         WHERE id = $1 AND status = 'created'`,
        [paymentId, failureCode, failureReason],
      )
    },

    async cancelCheckout({ paymentId, patientId }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET status = 'cancelled_checkout',
             updated_at = current_timestamp
         WHERE id = $1
           AND patient_id = $2
           AND status IN ('created', 'checkout_started')
         RETURNING *`,
        [paymentId, patientId],
      )
      return result.rows[0] ?? null
    },

    async confirmCapturedPayment({ paymentId, razorpayPaymentId, patientName, webhook }) {
      async function confirm(client, id) {
        const paymentResult = await client.query(
          `SELECT bp.*, p_user.full_name AS patient_name, d_user.full_name AS doctor_name
           FROM booking_payments bp
           JOIN users p_user ON p_user.id = bp.patient_id
           JOIN users d_user ON d_user.id = bp.doctor_id
           WHERE bp.id = $1
           FOR UPDATE OF bp`,
          [id],
        )
        const payment = paymentResult.rows[0]
        if (!payment) throw new PaymentDataError('PAYMENT_NOT_FOUND')

        if (payment.status === 'captured' && payment.appointment_id) {
          if (payment.razorpay_payment_id && payment.razorpay_payment_id !== razorpayPaymentId) {
            throw new PaymentDataError('PAYMENT_CONFLICT')
          }
          return { outcome: 'ALREADY_CONFIRMED', payment }
        }

        if (payment.status === 'reconciliation_required') {
          return { outcome: 'RECONCILIATION_REQUIRED', payment }
        }

        if (webhook && (webhook.amount !== Number(payment.amount_paise) || webhook.currency !== payment.currency)) {
          const reconciled = await reconcileOrderMismatch(client, {
            paymentId: payment.id,
            razorpayPaymentId,
            code: 'WEBHOOK_AMOUNT_CURRENCY_MISMATCH',
            reason: 'Webhook payment amount or currency did not match expected order.',
          })
          return { outcome: 'RECONCILIATION_REQUIRED', payment: reconciled }
        }

        await client.query(
          `SELECT pg_advisory_xact_lock_shared(
             hashtextextended('medreach:doctor-availability:' || $1::text, 0)
           )`,
          [payment.doctor_id],
        )

        const slotResult = await client.query(
          `SELECT
             s.id,
             s.is_active,
             doctor_user.is_enabled AS doctor_is_enabled,
             doctor_user.email AS doctor_email,
             verification.status AS verification_status,
             ${slotExceptionSql} AS is_exception_blocked
           FROM slots s
           JOIN availability_blocks ab ON ab.id = s.availability_block_id
           JOIN doctor_profiles dp ON dp.user_id = ab.doctor_id
           JOIN users doctor_user ON doctor_user.id = dp.user_id
           JOIN doctor_verifications verification ON verification.doctor_id = dp.user_id
           WHERE s.id = $1
           FOR UPDATE OF s, ab, dp, doctor_user, verification`,
          [payment.slot_id],
        )
        const slot = slotResult.rows[0]
        const occupancy = slot && await readSlotOccupancy(client, slot.id, payment.id)
        const slotAvailable = Boolean(
          slot
          && slot.is_active
          && occupancy.is_future
          && slot.doctor_is_enabled
          && !isNonLoginDemoAccount(slot.doctor_email)
          && slot.verification_status === 'approved'
          && !occupancy.is_booked
          && !occupancy.is_reserved
          && !slot.is_exception_blocked,
        )

        if (!slotAvailable) {
          const reconciled = await client.query(
            `UPDATE booking_payments
             SET status = 'reconciliation_required',
                 refund_status = 'refund_required',
                 razorpay_payment_id = $2,
                 captured_at = COALESCE(captured_at, current_timestamp),
                 refund_requested_at = COALESCE(refund_requested_at, current_timestamp),
                 failure_code = 'LATE_PAYMENT_SLOT_UNAVAILABLE',
                 failure_reason = 'Payment succeeded after the slot became unavailable. Refund required.',
                 updated_at = current_timestamp
             WHERE id = $1
             RETURNING *`,
            [payment.id, razorpayPaymentId],
          )

          await client.query(
            `INSERT INTO notifications (recipient_user_id, type, message, action_path)
             VALUES ($1, 'payment_reconciliation_required', $2, '/appointments')`,
            [
              payment.patient_id,
              `Your payment for ${payment.doctor_name} could not confirm the slot because it is no longer available. Refund is required.`,
            ],
          )

          return { outcome: 'RECONCILIATION_REQUIRED', payment: reconciled.rows[0] }
        }

        const appointmentResult = await client.query(
          `INSERT INTO appointments (patient_id, slot_id, fee_snapshot)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [payment.patient_id, payment.slot_id, payment.fee_snapshot_inr],
        )
        const appointmentId = appointmentResult.rows[0].id

        const updatedPayment = await client.query(
          `UPDATE booking_payments
           SET status = 'captured',
               appointment_id = $2,
               razorpay_payment_id = $3,
               captured_at = current_timestamp,
               updated_at = current_timestamp
           WHERE id = $1
           RETURNING *`,
          [payment.id, appointmentId, razorpayPaymentId],
        )

        const resolvedPatientName = patientName || payment.patient_name
        await client.query(
          `INSERT INTO notifications (recipient_user_id, type, message, action_path)
           VALUES ($1, 'appointment_booked', $2, $3)`,
          [payment.patient_id, `Your appointment with ${payment.doctor_name} is confirmed.`, `/appointments/${appointmentId}`],
        )
        await client.query(
          `INSERT INTO notifications (recipient_user_id, type, message, action_path)
           VALUES ($1, 'appointment_booked', $2, $3)`,
          [payment.doctor_id, `A new appointment was booked by ${resolvedPatientName}.`, `/appointments/${appointmentId}`],
        )

        return {
          outcome: 'CONFIRMED',
          payment: updatedPayment.rows[0],
          appointmentId: Number(appointmentId),
        }
      }
      return webhook
        ? withWebhookPayment(databaseProvider, webhook, confirm)
        : withTransaction(databaseProvider, client => confirm(client, paymentId))
    },

    async markWebhookFailed({ webhook, failureCode, failureReason }) {
      return withWebhookPayment(databaseProvider, webhook, async (client, id) => {
        await client.query(
          `UPDATE booking_payments
           SET status = 'failed',
               razorpay_payment_id = COALESCE(razorpay_payment_id, $2),
               failure_code = $3,
               failure_reason = $4,
               updated_at = current_timestamp
           WHERE id = $1
             AND status IN ('created', 'checkout_started')`,
          [id, webhook.paymentId ?? null, failureCode ?? null, failureReason ?? null],
        )
        return { outcome: 'RECORDED' }
      })
    },

    async markOrderMismatchReconciliation({ paymentId, razorpayPaymentId, code, reason }) {
      return reconcileOrderMismatch(databaseProvider(), { paymentId, razorpayPaymentId, code, reason })
    },

    async markRefundProcessed({ webhook, refund }) {
      return withWebhookPayment(databaseProvider, webhook, async (client, id) => {
        const { rows: [row] } = await client.query('SELECT * FROM booking_payments WHERE id = $1', [id])
        await applyRefundResult(client, row, refund)
        return { outcome: 'RECORDED' }
      })
    },

    async listAdminRefunds({ status } = {}) {
      const allowedStatuses = ['refund_required', 'refund_pending', 'refund_failed', 'partially_refunded', 'refunded']
      const filterStatus = allowedStatuses.includes(status) ? status : null
      const result = await databaseProvider().query(
        `SELECT bp.*, p.full_name AS patient_name, d.full_name AS doctor_name, s.start_at, s.end_at
         FROM booking_payments bp
         JOIN users p ON p.id = bp.patient_id
         JOIN users d ON d.id = bp.doctor_id
         JOIN slots s ON s.id = bp.slot_id
         WHERE ($1::text IS NULL AND bp.refund_status <> 'none')
            OR ($1::text IS NOT NULL AND bp.refund_status = $1)
         ORDER BY bp.refund_requested_at DESC NULLS LAST, bp.id DESC`,
        [filterStatus],
      )
      return result.rows
    },

    async beginAdminRefund({ paymentId, adminId }) {
      return withTransaction(databaseProvider, async client => {
        const adminCheck = await client.query(
          "SELECT id FROM users WHERE id = $1 AND role = 'admin' AND is_enabled = TRUE FOR SHARE",
          [adminId],
        )
        if (!adminCheck.rows[0]) throw new PaymentDataError('ADMIN_REQUIRED')

        const result = await client.query(
          'SELECT * FROM booking_payments WHERE id = $1 FOR UPDATE',
          [paymentId],
        )
        const row = result.rows[0]
        if (!row) throw new PaymentDataError('PAYMENT_NOT_FOUND')
        if (bookingRefundRequiresReview(row) || bookingRefundRetryNeedsReview(row)) throw new PaymentDataError('REFUND_REVIEW_REQUIRED')
        if (
          !['captured', 'reconciliation_required'].includes(row.status)
          || !row.razorpay_payment_id
          || !['refund_required', 'refund_failed', 'partially_refunded'].includes(row.refund_status)
          || Number(row.amount_paise) - Number(row.refunded_paise ?? 0) <= 0
        ) {
          throw new PaymentDataError('REFUND_NOT_ELIGIBLE')
        }

        const updated = await client.query(
          `UPDATE booking_payments
           SET refund_status = 'refund_pending',
               refund_initiated_by_user_id = $2,
               refund_attempt_id = $3,
               refund_attempt_provider_id = NULL,
               refund_initiated_at = current_timestamp,
               refund_failure_reason = NULL,
               updated_at = current_timestamp
           WHERE id = $1
           RETURNING *`,
          [paymentId, adminId, randomUUID()],
        )
        return updated.rows[0]
      })
    },

    async completeAdminRefund({ paymentId, attemptId, refund }) {
      return withTransaction(databaseProvider, async client => {
        const { rows: [row] } = await client.query('SELECT * FROM booking_payments WHERE id = $1 FOR UPDATE', [paymentId])
        if (!row) throw new PaymentDataError('PAYMENT_NOT_FOUND')
        return applyRefundResult(client, row, refund, attemptId)
      })
    },

    async failAdminRefund({ paymentId, attemptId, reason, uncertain = false }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET refund_status = CASE WHEN $3 THEN 'refund_pending' ELSE 'refund_failed' END,
             refund_attempt_id = CASE WHEN $3 THEN refund_attempt_id ELSE NULL END,
             refund_attempt_provider_id = CASE WHEN $3 THEN refund_attempt_provider_id ELSE NULL END,
             refund_failure_reason = $2,
             updated_at = current_timestamp
         WHERE id = $1 AND refund_status = 'refund_pending' AND refund_attempt_id = $4
         RETURNING *`,
        [paymentId, reason, uncertain, attemptId],
      )
      return result.rows[0] ?? null
    },
  }
}

export const paymentRepository = createPaymentRepository()
