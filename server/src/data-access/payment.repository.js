import { getPool } from '../db/pool.js'
import { isNonLoginDemoAccount } from '../security/demo-accounts.js'
import { activeAvailabilityExceptionExistsSql } from './availability-exception-predicate.js'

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
      && ['booking_payments_active_slot_unique', 'appointments_booked_slot_unique'].includes(error.constraint)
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

export function createPaymentRepository(databaseProvider = getPool) {
  return {
    async findByIdempotencyKey({ patientId, idempotencyKey }) {
      const result = await databaseProvider().query(
        `SELECT * FROM booking_payments
         WHERE patient_id = $1 AND idempotency_key = $2`,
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

    async findByIdForPatient({ paymentId, patientId }) {
      const result = await databaseProvider().query(
        `SELECT bp.*, d.full_name AS doctor_name, s.start_at, s.end_at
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

    async createSlotReservation({ patientId, slotId, idempotencyKey, reservationMinutes = 10 }) {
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
             AND reservation_expires_at <= current_timestamp`,
          [slotId],
        )

        // If the same patient already holds an active reservation with a Razorpay order, reuse it.
        const existingActive = await client.query(
          `SELECT * FROM booking_payments
           WHERE slot_id = $1
             AND patient_id = $2
             AND status IN ('created', 'checkout_started', 'uncertain')
             AND reservation_expires_at > current_timestamp
           FOR UPDATE`,
          [slotId, patientId],
        )
        if (existingActive.rows[0]?.razorpay_order_id) {
          return { reused: true, payment: existingActive.rows[0] }
        }
        if (existingActive.rows[0]?.status === 'uncertain') {
          return { uncertain: true, payment: existingActive.rows[0] }
        }

        const slotResult = await client.query(
          `SELECT
             s.id,
             s.start_at,
             s.end_at,
             s.is_active,
             s.start_at > current_timestamp AS is_future,
             ab.doctor_id,
             ab.effective_fee,
             dp.default_fee,
             doctor_user.full_name AS doctor_name,
             doctor_user.email AS doctor_email,
             doctor_user.is_enabled AS doctor_is_enabled,
             verification.status AS verification_status,
             EXISTS (
               SELECT 1 FROM appointments existing
               WHERE existing.slot_id = s.id AND existing.status = 'booked'
             ) AS is_booked,
             EXISTS (
               SELECT 1 FROM booking_payments bp
               WHERE bp.slot_id = s.id
                 AND bp.status IN ('created', 'checkout_started')
                 AND bp.reservation_expires_at > current_timestamp
             ) AS is_reserved,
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
        if (
          !slot
          || !slot.is_active
          || !slot.is_future
          || !slot.doctor_is_enabled
          || isNonLoginDemoAccount(slot.doctor_email)
          || slot.verification_status !== 'approved'
          || slot.is_booked
          || slot.is_reserved
          || slot.is_exception_blocked
        ) {
          throw new PaymentDataError('SLOT_UNAVAILABLE')
        }

        const feeSnapshot = slot.effective_fee ?? slot.default_fee
        const amountPaise = feeSnapshot == null ? 0 : Math.round(Number(feeSnapshot) * 100)
        if (amountPaise <= 0) {
          throw new PaymentDataError('FREE_SLOT_NO_PAYMENT')
        }

        const inserted = await client.query(
          `INSERT INTO booking_payments (
             patient_id, doctor_id, slot_id, idempotency_key, amount_paise, fee_snapshot_inr,
             currency, status, reservation_expires_at
           ) VALUES (
             $1, $2, $3, $4, $5, $6, 'INR', 'created',
             current_timestamp + make_interval(mins => $7)
           )
           RETURNING *`,
          [patientId, slot.doctor_id, slot.id, idempotencyKey ?? null, amountPaise, feeSnapshot, reservationMinutes],
        )

        return { reused: false, payment: inserted.rows[0], doctorName: slot.doctor_name }
      })
    },

    async attachOrder({ paymentId, razorpayOrderId }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET razorpay_order_id = $2,
             status = 'checkout_started',
             failure_code = NULL,
             failure_reason = NULL,
             updated_at = current_timestamp
         WHERE id = $1 AND status IN ('created', 'uncertain')
         RETURNING *`,
        [paymentId, razorpayOrderId],
      )
      return result.rows[0] ?? null
    },

    async markOrderCreationFailed({ paymentId, failureCode, failureReason }) {
      await databaseProvider().query(
        `UPDATE booking_payments
         SET status = 'failed',
             failure_code = $2,
             failure_reason = $3,
             updated_at = current_timestamp
         WHERE id = $1 AND status IN ('created', 'uncertain')`,
        [paymentId, failureCode, failureReason],
      )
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

    async confirmCapturedPayment({ paymentId, razorpayPaymentId, patientName }) {
      return withTransaction(databaseProvider, async client => {
        const paymentResult = await client.query(
          `SELECT bp.*, p_user.full_name AS patient_name, d_user.full_name AS doctor_name
           FROM booking_payments bp
           JOIN users p_user ON p_user.id = bp.patient_id
           JOIN users d_user ON d_user.id = bp.doctor_id
           WHERE bp.id = $1
           FOR UPDATE OF bp`,
          [paymentId],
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
             s.start_at > current_timestamp AS is_future,
             doctor_user.is_enabled AS doctor_is_enabled,
             doctor_user.email AS doctor_email,
             verification.status AS verification_status,
             EXISTS (
               SELECT 1 FROM appointments existing
               WHERE existing.slot_id = s.id AND existing.status = 'booked'
             ) AS is_booked,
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
        const slotAvailable = Boolean(
          slot
          && slot.is_active
          && slot.is_future
          && slot.doctor_is_enabled
          && !isNonLoginDemoAccount(slot.doctor_email)
          && slot.verification_status === 'approved'
          && !slot.is_booked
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
      })
    },

    async recordWebhookEvent({ eventId, eventType, orderId, paymentId }) {
      const result = await databaseProvider().query(
        `INSERT INTO payment_webhook_events (event_id, event_type, razorpay_order_id, razorpay_payment_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (event_id) DO NOTHING
         RETURNING id`,
        [eventId, eventType, orderId ?? null, paymentId ?? null],
      )
      return result.rows.length > 0
    },

    async markWebhookFailed({ orderId, paymentId, failureCode, failureReason }) {
      await databaseProvider().query(
        `UPDATE booking_payments
         SET status = 'failed',
             razorpay_payment_id = COALESCE(razorpay_payment_id, $2),
             failure_code = $3,
             failure_reason = $4,
             updated_at = current_timestamp
         WHERE razorpay_order_id = $1
           AND status IN ('created', 'checkout_started')`,
        [orderId, paymentId ?? null, failureCode ?? null, failureReason ?? null],
      )
    },

    async markOrderMismatchReconciliation({ paymentId, razorpayPaymentId, code, reason }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET status = 'reconciliation_required',
             refund_status = 'refund_required',
             razorpay_payment_id = COALESCE(razorpay_payment_id, $2),
             refund_requested_at = COALESCE(refund_requested_at, current_timestamp),
             failure_code = $3,
             failure_reason = $4,
             updated_at = current_timestamp
         WHERE id = $1 AND status <> 'captured'
         RETURNING *`,
        [paymentId, razorpayPaymentId ?? null, code, reason],
      )
      return result.rows[0] ?? null
    },

    async markRefundProcessed({ razorpayPaymentId, refundId, refundedPaise }) {
      await databaseProvider().query(
        `UPDATE booking_payments
         SET refunded_paise = LEAST(
               amount_paise,
               refunded_paise + COALESCE($3::integer, amount_paise - refunded_paise)
             ),
             refund_status = CASE
               WHEN LEAST(
                 amount_paise,
                 refunded_paise + COALESCE($3::integer, amount_paise - refunded_paise)
               ) >= amount_paise THEN 'refunded'
               ELSE 'partially_refunded'
             END,
             razorpay_refund_id = COALESCE($2::varchar, razorpay_refund_id),
             refund_failure_reason = NULL,
             refunded_at = COALESCE(refunded_at, current_timestamp),
             updated_at = current_timestamp
         WHERE razorpay_payment_id = $1
           AND (
             $2::varchar IS NULL
             OR razorpay_refund_id IS DISTINCT FROM $2::varchar
             OR refund_status = 'refund_pending'
           )`,
        [razorpayPaymentId, refundId ?? null, refundedPaise ?? null],
      )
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
               refund_initiated_at = current_timestamp,
               refund_failure_reason = NULL,
               updated_at = current_timestamp
           WHERE id = $1
           RETURNING *`,
          [paymentId, adminId],
        )
        return updated.rows[0]
      })
    },

    async completeAdminRefund({ paymentId, razorpayRefundId, providerStatus, refundedPaise }) {
      const processed = providerStatus === 'processed'
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET refunded_paise = CASE
               WHEN $2::boolean THEN LEAST(amount_paise, refunded_paise + COALESCE($4::integer, amount_paise - refunded_paise))
               ELSE refunded_paise
             END,
             refund_status = CASE
               WHEN NOT $2::boolean THEN 'refund_pending'
               WHEN LEAST(amount_paise, refunded_paise + COALESCE($4::integer, amount_paise - refunded_paise)) >= amount_paise THEN 'refunded'
               ELSE 'partially_refunded'
             END,
             razorpay_refund_id = COALESCE($3::varchar, razorpay_refund_id),
             refunded_at = CASE WHEN $2::boolean THEN COALESCE(refunded_at, current_timestamp) ELSE refunded_at END,
             refund_failure_reason = NULL,
             updated_at = current_timestamp
         WHERE id = $1
         RETURNING *`,
        [paymentId, processed, razorpayRefundId ?? null, refundedPaise ?? null],
      )
      return result.rows[0] ?? null
    },

    async failAdminRefund({ paymentId, reason, uncertain = false }) {
      const result = await databaseProvider().query(
        `UPDATE booking_payments
         SET refund_status = CASE WHEN $3 THEN 'refund_pending' ELSE 'refund_failed' END,
             refund_failure_reason = $2,
             updated_at = current_timestamp
         WHERE id = $1 AND refund_status = 'refund_pending'
         RETURNING *`,
        [paymentId, reason, uncertain],
      )
      return result.rows[0] ?? null
    },
  }
}

export const paymentRepository = createPaymentRepository()
