import { getPool } from '../db/pool.js'
import { isNonLoginDemoAccount } from '../security/demo-accounts.js'
import { sameBigintId, sortUniqueBigintIds } from '../lib/marketplace-ids.js'
import { activeAvailabilityExceptionExistsSql } from './availability-exception-predicate.js'

const slotExceptionSql = activeAvailabilityExceptionExistsSql({
  doctorId: 'ab.doctor_id',
  startAt: 's.start_at',
  endAt: 's.end_at',
})

export class AppointmentDataError extends Error {
  constructor(code) {
    super(code)
    this.name = 'AppointmentDataError'
    this.code = code
  }
}

const appointmentSelect = `
  SELECT
    a.id,
    a.patient_id,
    a.slot_id,
    a.rescheduled_from_appointment_id,
    a.status,
    a.fee_snapshot,
    a.cancelled_by_user_id,
    a.cancellation_reason,
    a.cancelled_at,
    a.ready_at,
    a.room_opened_at,
    a.no_show_marked_at,
    consultation.id AS consultation_id,
    consultation.started_at AS consultation_started_at,
    consultation.finished_at AS consultation_finished_at,
    bp.id AS payment_id,
    bp.mode AS payment_mode,
    bp.status AS payment_status,
    bp.refund_status AS payment_refund_status,
    bp.amount_paise AS payment_amount_paise,
    bp.refunded_paise AS payment_refunded_paise,
    bp.currency AS payment_currency,
    bp.razorpay_order_id AS payment_order_id,
    bp.razorpay_payment_id AS payment_razorpay_id,
    bp.captured_at AS payment_captured_at,
    bp.refund_requested_at AS payment_refund_requested_at,
    bp.refunded_at AS payment_refunded_at,
    a.created_at,
    a.updated_at,
    patient_user.full_name AS patient_name,
    patient_user.email AS patient_email,
    ab.doctor_id,
    doctor_user.full_name AS doctor_name,
    s.start_at,
    s.end_at,
    s.is_active AS slot_is_active,
    (
      SELECT replacement.id
      FROM appointments replacement
      WHERE replacement.rescheduled_from_appointment_id = a.id
      LIMIT 1
    ) AS replacement_appointment_id,
    COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('id', specialization.id, 'name', specialization.name)
        ORDER BY specialization.name
      )
      FROM doctor_specializations doctor_specialization
      JOIN specializations specialization
        ON specialization.id = doctor_specialization.specialization_id
      WHERE doctor_specialization.doctor_id = ab.doctor_id
    ), '[]'::jsonb) AS specializations
  FROM appointments a
  JOIN patient_profiles patient ON patient.user_id = a.patient_id
  JOIN users patient_user ON patient_user.id = patient.user_id
  JOIN slots s ON s.id = a.slot_id
  JOIN availability_blocks ab ON ab.id = s.availability_block_id
  JOIN doctor_profiles doctor ON doctor.user_id = ab.doctor_id
  JOIN users doctor_user ON doctor_user.id = doctor.user_id
  LEFT JOIN consultations consultation ON consultation.appointment_id = a.id
  LEFT JOIN booking_payments bp ON bp.appointment_id = a.id
`

async function withTransaction(databaseProvider, work) {
  const client = await databaseProvider().connect()

  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK')

    if (
      error?.code === '23505'
      && ['appointments_booked_slot_unique', 'appointments_reschedule_replacement_unique'].includes(error.constraint)
    ) {
      throw new AppointmentDataError('SLOT_UNAVAILABLE')
    }

    throw error
  } finally {
    client.release()
  }
}

async function resolveSlotDoctorId(client, slotId) {
  const result = await client.query(
    `SELECT ab.doctor_id
     FROM slots s
     JOIN availability_blocks ab ON ab.id = s.availability_block_id
     WHERE s.id = $1`,
    [slotId],
  )
  const doctor = result.rows[0]

  if (!doctor) throw new AppointmentDataError('SLOT_UNAVAILABLE')
  return doctor.doctor_id
}

async function resolveAppointmentDoctor(client, appointmentId) {
  const result = await client.query(
    `SELECT a.patient_id, ab.doctor_id
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN availability_blocks ab ON ab.id = s.availability_block_id
     WHERE a.id = $1`,
    [appointmentId],
  )

  return result.rows[0] ?? null
}

async function lockDoctorAvailabilityShared(client, doctorId) {
  await client.query(
    `SELECT pg_advisory_xact_lock_shared(
       hashtextextended('medreach:doctor-availability:' || $1::text, 0)
     )`,
    [doctorId],
  )
}

async function lockDoctorAvailabilitiesShared(client, doctorIds) {
  const uniqueDoctorIds = [...new Map(doctorIds.map(id => [String(id), id])).values()]
  uniqueDoctorIds.sort((left, right) => {
    const leftId = BigInt(left)
    const rightId = BigInt(right)
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
  })

  for (const doctorId of uniqueDoctorIds) {
    await lockDoctorAvailabilityShared(client, doctorId)
  }
}

async function lockSlot(client, slotId) {
  const result = await client.query(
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
         SELECT 1
         FROM appointments existing
         WHERE existing.slot_id = s.id
           AND existing.status = 'booked'
       ) AS is_booked,
       EXISTS (
         SELECT 1
         FROM booking_payments bp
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

  const slot = result.rows[0]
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
    throw new AppointmentDataError('SLOT_UNAVAILABLE')
  }

  return slot
}

async function lockAppointment(client, appointmentId) {
  const result = await client.query(
    `SELECT
       a.*,
       s.start_at,
       s.end_at,
       s.is_active AS slot_is_active,
       s.start_at > current_timestamp AS is_future,
       ab.doctor_id,
       patient_user.full_name AS patient_name,
       doctor_user.full_name AS doctor_name
     FROM appointments a
     JOIN patient_profiles patient ON patient.user_id = a.patient_id
     JOIN users patient_user ON patient_user.id = patient.user_id
     JOIN slots s ON s.id = a.slot_id
     JOIN availability_blocks ab ON ab.id = s.availability_block_id
     JOIN users doctor_user ON doctor_user.id = ab.doctor_id
     WHERE a.id = $1
     FOR UPDATE OF a, s, ab`,
    [appointmentId],
  )

  return result.rows[0] ?? null
}

async function lockConsultation(client, appointmentId) {
  const result = await client.query(
    `SELECT id, appointment_id, started_at, finished_at, created_at, updated_at
     FROM consultations
     WHERE appointment_id = $1
     FOR UPDATE`,
    [appointmentId],
  )
  return result.rows[0] ?? null
}

async function findAppointment(client, appointmentId) {
  const result = await client.query(
    `${appointmentSelect}
     WHERE a.id = $1`,
    [appointmentId],
  )
  return result.rows[0] ?? null
}

async function findClinicalWorkspace(client, appointmentId) {
  const result = await client.query(
    `SELECT
       consultation.id,
       consultation.appointment_id,
       consultation.started_at,
       consultation.finished_at,
       consultation.notes,
       consultation.follow_up_interval,
       consultation.follow_up_unit,
       consultation.follow_up_target_at,
       a.status AS appointment_status,
       a.patient_id,
       ab.doctor_id,
       COALESCE((
         SELECT jsonb_agg(jsonb_build_object(
           'id', item.id::text,
           'medicineId', item.medicine_id::text,
           'authorizedQuantity', item.authorized_quantity,
           'medicineName', item.medicine_name,
           'dosage', item.dosage,
           'frequency', item.frequency,
           'duration', item.duration,
           'instructions', COALESCE(item.instructions, '')
         ) ORDER BY item.position)
         FROM consultation_prescription_items item
         WHERE item.consultation_id = consultation.id
       ), '[]'::jsonb) AS prescription_items
     FROM consultations consultation
     JOIN appointments a ON a.id = consultation.appointment_id
     JOIN slots s ON s.id = a.slot_id
     JOIN availability_blocks ab ON ab.id = s.availability_block_id
     WHERE consultation.appointment_id = $1`,
    [appointmentId],
  )
  return result.rows[0] ?? null
}

async function createNotification(client, recipientUserId, type, message, appointmentId) {
  await client.query(
    `INSERT INTO notifications (recipient_user_id, type, message, action_path)
     VALUES ($1, $2, $3, $4)`,
    [recipientUserId, type, message, `/appointments/${appointmentId}`],
  )
}

function noShowMessage(appointment) {
  const formatter = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
  const parts = Object.fromEntries(formatter.formatToParts(new Date(appointment.start_at)).map(part => [part.type, part.value]))
  return `You were marked as not attending your consultation with ${appointment.doctor_name} on ${parts.day} ${parts.month} at ${parts.hour}:${parts.minute} ${parts.dayPeriod.toUpperCase()}.`
}

function before(value, boundary) {
  return new Date(value).getTime() < new Date(boundary).getTime()
}

function atOrAfter(value, boundary) {
  return new Date(value).getTime() >= new Date(boundary).getTime()
}

export function createAppointmentRepository(databaseProvider = getPool) {
  return {
  async book({ patientId, patientName, slotId, paymentProviderAvailable = false }) {
    return withTransaction(databaseProvider, async client => {
      const doctorId = await resolveSlotDoctorId(client, slotId)
      await lockDoctorAvailabilityShared(client, doctorId)
      const slot = await lockSlot(client, slotId)
      const feeSnapshot = slot.effective_fee ?? slot.default_fee
      if (feeSnapshot != null && Number(feeSnapshot) > 0) {
        throw new AppointmentDataError(paymentProviderAvailable ? 'PAYMENT_REQUIRED' : 'PAYMENT_PROVIDER_UNAVAILABLE')
      }
      const result = await client.query(
        `INSERT INTO appointments (patient_id, slot_id, fee_snapshot)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [patientId, slot.id, feeSnapshot],
      )
      const appointmentId = result.rows[0].id

      await createNotification(
        client,
        patientId,
        'appointment_booked',
        `Your appointment with ${slot.doctor_name} is confirmed.`,
        appointmentId,
      )
      await createNotification(
        client,
        slot.doctor_id,
        'appointment_booked',
        `A new appointment was booked by ${patientName}.`,
        appointmentId,
      )

      return findAppointment(client, appointmentId)
    })
  },

  async listForPatient(patientId) {
    const result = await databaseProvider().query(
      `${appointmentSelect}
       WHERE a.patient_id = $1`,
      [patientId],
    )
    return result.rows
  },

  async listForDoctor(doctorId) {
    const result = await databaseProvider().query(
      `${appointmentSelect}
       WHERE ab.doctor_id = $1`,
      [doctorId],
    )
    return result.rows
  },

  async findById(appointmentId) {
    return findAppointment(databaseProvider(), appointmentId)
  },

  async getClinicalWorkspace({ appointmentId, userId, userRole }) {
    const workspace = await findClinicalWorkspace(databaseProvider(), appointmentId)
    if (!workspace) throw new AppointmentDataError('CLINICAL_WORKSPACE_UNAVAILABLE')
    const isAssignedDoctor = userRole === 'doctor' && sameBigintId(workspace.doctor_id, userId)
    const isFinishedOwner = userRole === 'patient'
      && sameBigintId(workspace.patient_id, userId)
      && workspace.appointment_status === 'completed'
      && Boolean(workspace.finished_at)
    if (!isAssignedDoctor && !isFinishedOwner) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
    return workspace
  },

  async saveClinicalDraft({ appointmentId, doctorId, draft }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.doctor_id, doctorId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      if (appointment.status !== 'booked' || !consultation || consultation.finished_at) {
        throw new AppointmentDataError('CLINICAL_WORKSPACE_LOCKED')
      }

      // Clinical locks precede catalog locks. Admin edits only lock catalog rows.
      const medicines = new Map()
      for (const id of sortUniqueBigintIds(draft.prescriptionItems.flatMap(item => item.medicineId == null ? [] : [item.medicineId]))) {
        const result = await client.query('SELECT id, name, is_active FROM medicines WHERE id = $1 FOR UPDATE', [id])
        const medicine = result.rows[0]
        if (!medicine?.is_active) throw new AppointmentDataError('PRESCRIPTION_MEDICINE_UNAVAILABLE')
        medicines.set(id, medicine)
      }

      await client.query(
        `UPDATE consultations
         SET notes = $2,
             follow_up_interval = $3,
             follow_up_unit = $4,
             follow_up_target_at = NULL,
             updated_at = current_timestamp
         WHERE appointment_id = $1`,
        [appointmentId, draft.notes, draft.followUp?.interval ?? null, draft.followUp?.unit ?? null],
      )
      await client.query(
        'DELETE FROM consultation_prescription_items WHERE consultation_id = $1',
        [consultation.id],
      )
      for (const [position, item] of draft.prescriptionItems.entries()) {
        await client.query(
          `INSERT INTO consultation_prescription_items (
             consultation_id, position, medicine_name, dosage, frequency, duration, instructions, medicine_id, authorized_quantity
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [consultation.id, position, item.medicineId == null ? item.medicineName : medicines.get(item.medicineId).name,
            item.dosage, item.frequency, item.duration, item.instructions || null, item.medicineId ?? null, item.authorizedQuantity ?? null],
        )
      }
      return findClinicalWorkspace(client, appointmentId)
    })
  },

  async cancel({ appointmentId, actorId, actorRole, reason, now = new Date() }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')

      const ownsAppointment = actorRole === 'patient' && sameBigintId(appointment.patient_id, actorId)
      const isAssignedDoctor = actorRole === 'doctor' && sameBigintId(appointment.doctor_id, actorId)
      if (!ownsAppointment && !isAssignedDoctor) {
        throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      }
      const consultation = await lockConsultation(client, appointmentId)
      const patientCutoff = new Date(new Date(appointment.start_at).getTime() + 15 * 60 * 1000)
      const withinActorWindow = actorRole === 'doctor' || before(now, patientCutoff)
      if (appointment.status !== 'booked' || consultation || !withinActorWindow) {
        throw new AppointmentDataError('APPOINTMENT_NOT_CANCELLABLE')
      }

      await client.query(
        `UPDATE appointments
         SET status = 'cancelled',
             cancelled_by_user_id = $2,
             cancellation_reason = $3,
             cancelled_at = current_timestamp,
             updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId, actorId, reason ?? null],
      )

      await client.query(
        `UPDATE booking_payments
         SET refund_status = 'refund_required',
             refund_requested_at = COALESCE(refund_requested_at, current_timestamp),
             updated_at = current_timestamp
         WHERE appointment_id = $1
           AND status = 'captured'
           AND refund_status = 'none'`,
        [appointmentId],
      )

      if (actorRole === 'doctor') {
        await client.query('UPDATE slots SET is_active = FALSE WHERE id = $1', [appointment.slot_id])
        await createNotification(
          client,
          appointment.patient_id,
          'appointment_cancelled',
          `${appointment.doctor_name} cancelled your appointment${reason ? `: ${reason}` : '.'}`,
          appointmentId,
        )
      } else {
        await createNotification(
          client,
          appointment.doctor_id,
          'appointment_cancelled',
          `${appointment.patient_name} cancelled their appointment.`,
          appointmentId,
        )
      }

      return findAppointment(client, appointmentId)
    })
  },

  async reschedule({ appointmentId, patientId, slotId, now = new Date() }) {
    return withTransaction(databaseProvider, async client => {
      const originalOwner = await resolveAppointmentDoctor(client, appointmentId)
      if (!originalOwner) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(originalOwner.patient_id, patientId)) {
        throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      }
      const targetDoctorId = await resolveSlotDoctorId(client, slotId)
      await lockDoctorAvailabilitiesShared(client, [originalOwner.doctor_id, targetDoctorId])

      const original = await lockAppointment(client, appointmentId)
      if (!original) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(original.patient_id, patientId)) {
        throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      }
      const consultation = await lockConsultation(client, appointmentId)
      const cutoff = new Date(new Date(original.start_at).getTime() + 15 * 60 * 1000)
      if (original.status !== 'booked' || consultation || !before(now, cutoff)) {
        throw new AppointmentDataError('APPOINTMENT_NOT_RESCHEDULABLE')
      }
      if (Number(original.slot_id) === slotId) {
        throw new AppointmentDataError('SAME_SLOT')
      }

      const newSlot = await lockSlot(client, slotId)
      const feeSnapshot = newSlot.effective_fee ?? newSlot.default_fee
      const paidResult = await client.query(
        `SELECT id, amount_paise
         FROM booking_payments
         WHERE appointment_id = $1 AND status = 'captured'
         FOR UPDATE`,
        [appointmentId],
      )
      const paidPayment = paidResult.rows[0] ?? null
      if (!paidPayment && Number(feeSnapshot) > 0) {
        throw new AppointmentDataError('PAYMENT_REQUIRED')
      }
      if (paidPayment) {
        const newFeePaise = feeSnapshot == null ? 0 : Math.round(Number(feeSnapshot) * 100)
        if (!sameBigintId(newSlot.doctor_id, original.doctor_id) || newFeePaise > Number(paidPayment.amount_paise)) {
          throw new AppointmentDataError('RESCHEDULE_PAYMENT_MISMATCH')
        }
      }

      await client.query(
        `UPDATE appointments
         SET status = 'rescheduled', updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId],
      )
      const insertResult = await client.query(
        `INSERT INTO appointments (
           patient_id, slot_id, rescheduled_from_appointment_id, fee_snapshot
         ) VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [patientId, newSlot.id, appointmentId, feeSnapshot],
      )
      const newAppointmentId = insertResult.rows[0].id

      if (paidPayment) {
        await client.query(
          `UPDATE booking_payments
           SET appointment_id = $2,
               slot_id = $3,
               updated_at = current_timestamp
           WHERE id = $1`,
          [paidPayment.id, newAppointmentId, newSlot.id],
        )
      }

      await createNotification(
        client,
        patientId,
        'appointment_rescheduled',
        `Your appointment was rescheduled with ${newSlot.doctor_name}.`,
        newAppointmentId,
      )
      await createNotification(
        client,
        original.doctor_id,
        'appointment_rescheduled',
        `${original.patient_name} rescheduled their appointment.`,
        appointmentId,
      )
      if (!sameBigintId(newSlot.doctor_id, original.doctor_id)) {
        await createNotification(
          client,
          newSlot.doctor_id,
          'appointment_booked',
          `A rescheduled appointment was booked by ${original.patient_name}.`,
          newAppointmentId,
        )
      }

      return findAppointment(client, newAppointmentId)
    })
  },

  async markReady({ appointmentId, patientId, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.patient_id, patientId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      const opensAt = new Date(new Date(appointment.start_at).getTime() - 15 * 60 * 1000)
      if (
        appointment.status !== 'booked'
        || consultation
        || !atOrAfter(now, opensAt)
        || !before(now, appointment.end_at)
      ) throw new AppointmentDataError('APPOINTMENT_NOT_READYABLE')

      await client.query(
        `UPDATE appointments
         SET ready_at = COALESCE(ready_at, $2), updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId, now],
      )
      return findAppointment(client, appointmentId)
    })
  },

  async openRoom({ appointmentId, doctorId, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.doctor_id, doctorId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      const opensAt = new Date(new Date(appointment.start_at).getTime() - 5 * 60 * 1000)
      if (
        appointment.status !== 'booked'
        || consultation
        || !atOrAfter(now, opensAt)
        || !before(now, appointment.end_at)
      ) throw new AppointmentDataError('ROOM_NOT_OPENABLE')

      await client.query(
        `UPDATE appointments
         SET room_opened_at = COALESCE(room_opened_at, $2), updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId, now],
      )
      return findAppointment(client, appointmentId)
    })
  },

  async beginConsultation({ appointmentId, doctorId, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.doctor_id, doctorId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      if (appointment.status === 'booked' && consultation?.finished_at == null && consultation) {
        return findAppointment(client, appointmentId)
      }
      const opensAt = new Date(new Date(appointment.start_at).getTime() - 5 * 60 * 1000)
      if (
        appointment.status !== 'booked'
        || consultation
        || !appointment.room_opened_at
        || !atOrAfter(now, opensAt)
        || !before(now, appointment.end_at)
      ) throw new AppointmentDataError('CONSULTATION_NOT_BEGINNABLE')

      await client.query(
        `INSERT INTO consultations (appointment_id, started_at)
         VALUES ($1, $2)`,
        [appointmentId, now],
      )
      return findAppointment(client, appointmentId)
    })
  },

  async markNoShow({ appointmentId, doctorId, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.doctor_id, doctorId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      const availableAt = new Date(new Date(appointment.start_at).getTime() + 15 * 60 * 1000)
      if (appointment.status !== 'booked' || consultation || !atOrAfter(now, availableAt)) {
        throw new AppointmentDataError('APPOINTMENT_NOT_NO_SHOWABLE')
      }

      await client.query(
        `UPDATE appointments
         SET status = 'no_show', no_show_marked_at = $2, updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId, now],
      )
      await createNotification(client, appointment.patient_id, 'appointment_no_show', noShowMessage(appointment), appointmentId)
      return findAppointment(client, appointmentId)
    })
  },

  async finishConsultation({ appointmentId, doctorId, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')
      if (!sameBigintId(appointment.doctor_id, doctorId)) throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      const consultation = await lockConsultation(client, appointmentId)
      if (appointment.status === 'completed' && consultation?.finished_at) {
        return findAppointment(client, appointmentId)
      }
      if (appointment.status !== 'booked' || !consultation || consultation.finished_at) {
        throw new AppointmentDataError('CONSULTATION_NOT_FINISHABLE')
      }

      await client.query(
        `UPDATE consultations
         SET finished_at = $2,
             follow_up_target_at = CASE
               WHEN follow_up_interval IS NULL THEN NULL
               WHEN follow_up_unit = 'weeks' THEN $2::timestamptz + (follow_up_interval * 7 * interval '1 day')
               ELSE $2::timestamptz + (follow_up_interval * interval '1 day')
             END,
             updated_at = current_timestamp
         WHERE appointment_id = $1`,
        [appointmentId, now],
      )
      await client.query(
        `UPDATE appointments
         SET status = 'completed', updated_at = current_timestamp
         WHERE id = $1`,
        [appointmentId],
      )
      return findAppointment(client, appointmentId)
    })
  },

  async authorizeVideoSession({ appointmentId, userId, userRole, now }) {
    return withTransaction(databaseProvider, async client => {
      const appointment = await lockAppointment(client, appointmentId)
      if (!appointment) throw new AppointmentDataError('APPOINTMENT_NOT_FOUND')

      const ownsAppointment = userRole === 'patient' && sameBigintId(appointment.patient_id, userId)
      const isAssignedDoctor = userRole === 'doctor' && sameBigintId(appointment.doctor_id, userId)
      if (!ownsAppointment && !isAssignedDoctor) {
        throw new AppointmentDataError('APPOINTMENT_ACCESS_DENIED')
      }

      const consultation = await lockConsultation(client, appointmentId)
      if (appointment.status !== 'booked' || consultation?.finished_at) {
        throw new AppointmentDataError('VIDEO_SESSION_UNAVAILABLE')
      }
      if (consultation) return { appointmentId: Number(appointment.id) }

      const doctorWindowOpensAt = new Date(new Date(appointment.start_at).getTime() - 5 * 60 * 1000)
      const withinUnstartedWindow = Boolean(appointment.room_opened_at)
        && before(now, appointment.end_at)
        && (userRole === 'patient' || atOrAfter(now, doctorWindowOpensAt))
      if (!withinUnstartedWindow) throw new AppointmentDataError('VIDEO_SESSION_UNAVAILABLE')

      return { appointmentId: Number(appointment.id) }
    })
  },
  }
}

export const appointmentRepository = createAppointmentRepository()
