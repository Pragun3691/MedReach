import { serializeLegacyBigintId } from '../lib/marketplace-ids.js'
import { randomUUID } from 'node:crypto'
import { getPool } from '../db/pool.js'
import { activeAvailabilityExceptionExistsSql } from './availability-exception-predicate.js'
import { heldBookingPayment } from './booking-reservation.js'

const requestedRangeExceptionSql = activeAvailabilityExceptionExistsSql({
  doctorId: '$1',
  startAt: '$2',
  endAt: '$3',
})

const listedSlotExceptionSql = activeAvailabilityExceptionExistsSql({
  doctorId: 'block.doctor_id',
  startAt: 'slot.start_at',
  endAt: 'slot.end_at',
})

export class AvailabilityDataError extends Error {
  constructor(code, details = null) {
    super(code)
    this.name = 'AvailabilityDataError'
    this.code = code
    this.details = details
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
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

async function lockDoctorForAvailability(client, doctorId) {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtextextended('medreach:doctor-availability:' || $1::text, 0)
     )`,
    [doctorId],
  )

  const doctorResult = await client.query(
    `SELECT u.is_enabled, verification.status AS verification_status
     FROM users u
     JOIN doctor_profiles profile ON profile.user_id = u.id
     JOIN doctor_verifications verification ON verification.doctor_id = u.id
     WHERE u.id = $1
       AND u.role = 'doctor'
     FOR UPDATE OF u, profile, verification`,
    [doctorId],
  )
  const doctor = doctorResult.rows[0]

  if (doctor && !doctor.is_enabled) {
    throw new AvailabilityDataError('ACCOUNT_DISABLED')
  }

  if (!doctor || doctor.verification_status !== 'approved') {
    throw new AvailabilityDataError('DOCTOR_NOT_APPROVED')
  }
}

const indiaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  day: '2-digit',
  month: '2-digit',
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
})

const indiaDateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  hour: '2-digit',
  hour12: false,
  minute: '2-digit',
  month: '2-digit',
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
})

function calendarDate(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  return indiaDate(new Date(value))
}

function clockTime(value) {
  return String(value).slice(0, 5)
}

function indiaDate(value) {
  const parts = Object.fromEntries(
    indiaDateFormatter.formatToParts(value).map(part => [part.type, part.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

function indiaDateTime(value) {
  const parts = Object.fromEntries(
    indiaDateTimeFormatter.formatToParts(value).map(part => [part.type, part.value]),
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
  }
}

function addDays(date, days) {
  const instant = new Date(`${date}T00:00:00.000Z`)
  instant.setUTCDate(instant.getUTCDate() + days)
  return instant.toISOString().slice(0, 10)
}

function isoWeekday(date) {
  const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay()
  return weekday === 0 ? 7 : weekday
}

function indiaInstant(date, time) {
  return new Date(`${date}T${clockTime(time)}:00+05:30`)
}

function canonicalWeekdays(weekdays) {
  return [...new Set(weekdays.map(Number))].sort((left, right) => left - right)
}

function earlierDate(left, right) {
  if (left === null) return right
  if (right === null) return left
  return left < right ? left : right
}

function laterDate(left, right) {
  return left > right ? left : right
}

function ruleWindow(rule, now) {
  const today = indiaDate(now)
  const horizon = addDays(today, 90)
  return {
    materializedThrough: earlierDate(rule.endsOn, horizon),
    today,
  }
}

function occurrencesForRule(rule, now) {
  const { materializedThrough, today } = ruleWindow(rule, now)
  const firstDate = laterDate(rule.startsOn, today)
  const occurrences = []

  for (let date = firstDate; date <= materializedThrough; date = addDays(date, 1)) {
    if (!rule.weekdays.includes(isoWeekday(date))) continue
    const startAt = indiaInstant(date, rule.startTime)
    if (startAt <= now) continue
    occurrences.push({
      date,
      startAt,
      endAt: indiaInstant(date, rule.endTime),
    })
  }

  return { materializedThrough, occurrences }
}

function hasFutureOccurrence(rule, now) {
  const today = indiaDate(now)
  const firstDate = laterDate(rule.startsOn, today)
  const lastDate = earlierDate(rule.endsOn, addDays(firstDate, 7))

  for (let date = firstDate; date <= lastDate; date = addDays(date, 1)) {
    if (rule.weekdays.includes(isoWeekday(date)) && indiaInstant(date, rule.startTime) > now) {
      return true
    }
  }
  return false
}

async function assertNoActiveRuleOverlap(client, rule, excludeRuleId = null) {
  const result = await client.query(
    `WITH candidates AS (
       SELECT
         recurring_rule.*,
         GREATEST(recurring_rule.starts_on, $2::date) AS overlap_start,
         LEAST(
           COALESCE(recurring_rule.ends_on, DATE '9999-12-31'),
           COALESCE($3::date, DATE '9999-12-31')
         ) AS overlap_end
       FROM recurring_availability_rules recurring_rule
       WHERE recurring_rule.doctor_id = $1
         AND recurring_rule.status = 'active'
         AND ($7::bigint IS NULL OR recurring_rule.id <> $7)
         AND recurring_rule.start_time < $5::time
         AND recurring_rule.end_time > $4::time
         AND recurring_rule.weekdays && $6::smallint[]
     )
     SELECT 1
     FROM candidates candidate
     WHERE candidate.overlap_start <= candidate.overlap_end
       AND EXISTS (
         SELECT 1
         FROM generate_series(
           candidate.overlap_start::timestamp,
           LEAST(candidate.overlap_end, candidate.overlap_start + 6)::timestamp,
           interval '1 day'
         ) occurrence_date
         WHERE EXTRACT(ISODOW FROM occurrence_date)::smallint = ANY(candidate.weekdays)
           AND EXTRACT(ISODOW FROM occurrence_date)::smallint = ANY($6::smallint[])
       )
     LIMIT 1`,
    [
      rule.doctorId,
      rule.startsOn,
      rule.endsOn,
      rule.startTime,
      rule.endTime,
      rule.weekdays,
      excludeRuleId,
    ],
  )

  if (result.rowCount > 0) throw new AvailabilityDataError('AVAILABILITY_OVERLAP')
}

async function assertNoSlotOverlap(client, doctorId, occurrence, excludeRuleId = null) {
  const result = await client.query(
    `SELECT 1
     FROM slots slot
     JOIN availability_blocks block ON block.id = slot.availability_block_id
     WHERE block.doctor_id = $1
       AND slot.start_at < $3
       AND slot.end_at > $2
       AND ($4::bigint IS NULL OR block.recurring_rule_id IS DISTINCT FROM $4)
       AND (
         slot.is_active = TRUE
         OR EXISTS (
           SELECT 1
           FROM appointments appointment
           WHERE appointment.slot_id = slot.id
             AND appointment.status = 'booked'
         )
       )
     LIMIT 1`,
    [doctorId, occurrence.startAt, occurrence.endAt, excludeRuleId],
  )

  if (result.rowCount > 0) throw new AvailabilityDataError('AVAILABILITY_OVERLAP')
}

async function assertNoActiveExceptionConflict(client, doctorId, occurrence) {
  const result = await client.query(
    `SELECT ${requestedRangeExceptionSql} AS has_exception`,
    [doctorId, occurrence.startAt, occurrence.endAt],
  )

  if (result.rows[0].has_exception) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_CONFLICT')
  }
}

function recurringRuleFromRow(row) {
  return {
    id: Number(row.id),
    doctorId: serializeLegacyBigintId(row.doctor_id),
    weekdays: row.weekdays.map(Number),
    startTime: clockTime(row.start_time),
    endTime: clockTime(row.end_time),
    startsOn: calendarDate(row.starts_on),
    endsOn: row.ends_on === null ? null : calendarDate(row.ends_on),
    fee: row.effective_fee === null ? null : Number(row.effective_fee),
    status: row.status,
    materializedThrough: row.materialized_through === null
      ? null
      : calendarDate(row.materialized_through),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function exceptionFromRow(row) {
  const rangeId = row.exception_group_id ?? null
  return {
    id: Number(row.id),
    doctorId: serializeLegacyBigintId(row.doctor_id),
    date: calendarDate(row.exception_date),
    allDay: row.all_day,
    startTime: row.start_time === null ? null : clockTime(row.start_time),
    endTime: row.end_time === null ? null : clockTime(row.end_time),
    rangeId,
    rangeStartDate: rangeId === null ? null : calendarDate(row.range_start_date),
    rangeEndDate: rangeId === null ? null : calendarDate(row.range_end_date),
    createdAt: new Date(row.created_at).toISOString(),
  }
}

function exceptionInput(input) {
  return {
    doctorId: input.doctorId,
    date: calendarDate(input.date),
    allDay: input.allDay,
    startTime: input.allDay ? null : clockTime(input.startTime),
    endTime: input.allDay ? null : clockTime(input.endTime),
  }
}

function assertExceptionIsNotPast(exception, now) {
  const today = indiaDate(now)
  if (exception.date < today) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_IN_PAST')
  }
  if (exception.date > today || exception.allDay) return

  if (indiaInstant(exception.date, exception.endTime) <= now) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_IN_PAST')
  }
}

async function assertNoActiveExceptionOverlap(client, exception) {
  const result = await client.query(
    `SELECT 1
     FROM availability_exceptions existing_exception
     WHERE existing_exception.doctor_id = $1
       AND existing_exception.exception_date = $2::date
       AND existing_exception.removed_at IS NULL
       AND (
         $3::boolean = TRUE
         OR existing_exception.all_day = TRUE
         OR (
           existing_exception.start_time < $5::time
           AND existing_exception.end_time > $4::time
         )
       )
     LIMIT 1`,
    [
      exception.doctorId,
      exception.date,
      exception.allDay,
      exception.startTime,
      exception.endTime,
    ],
  )

  if (result.rowCount > 0) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_OVERLAP')
  }
}

function conflictTime(value) {
  return new Date(value).toISOString()
}

async function assertNoBookedExceptionConflict(client, exception) {
  const result = await client.query(
    `SELECT slot.start_at, slot.end_at, EXISTS (
       SELECT 1 FROM booking_payments WHERE slot_id = slot.id AND ${heldBookingPayment}
     ) AS has_payment_hold
     FROM slots slot
     JOIN availability_blocks block ON block.id = slot.availability_block_id
     WHERE block.doctor_id = $1
       AND (
         EXISTS (SELECT 1 FROM appointments appointment
           WHERE appointment.slot_id = slot.id AND appointment.status = 'booked')
         OR EXISTS (SELECT 1 FROM booking_payments
           WHERE slot_id = slot.id AND ${heldBookingPayment})
       )
       AND (slot.start_at AT TIME ZONE 'Asia/Kolkata')::date = $2::date
       AND (
         $3::boolean = TRUE
         OR (
           (slot.start_at AT TIME ZONE 'Asia/Kolkata') < $2::date + $5::time
           AND (slot.end_at AT TIME ZONE 'Asia/Kolkata') > $2::date + $4::time
         )
       )
     ORDER BY slot.start_at, slot.id`,
    [
      exception.doctorId,
      exception.date,
      exception.allDay,
      exception.startTime,
      exception.endTime,
    ],
  )

  if (result.rowCount > 0) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_BOOKED_CONFLICT', {
      conflictCount: result.rowCount,
      ...(result.rows.some(row => row.has_payment_hold) ? { includesReservations: true } : {}),
      conflicts: result.rows.map(row => ({
        startAt: conflictTime(row.start_at),
        endAt: conflictTime(row.end_at),
      })),
    })
  }
}

function exceptionRangeInput(input) {
  return {
    doctorId: input.doctorId,
    startDate: calendarDate(input.startDate),
    endDate: calendarDate(input.endDate),
  }
}

function exceptionRangeDayCount(range) {
  const start = new Date(`${range.startDate}T00:00:00.000Z`)
  const end = new Date(`${range.endDate}T00:00:00.000Z`)
  return Math.floor((end - start) / 86400000) + 1
}

function assertExceptionRange(range, now) {
  const dayCount = exceptionRangeDayCount(range)
  if (dayCount < 2 || dayCount > 31) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_RANGE_INVALID')
  }
  if (range.startDate < indiaDate(now)) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_IN_PAST')
  }
}

async function assertNoActiveExceptionRangeOverlap(client, range) {
  const result = await client.query(
    `SELECT 1
     FROM availability_exceptions existing_exception
     WHERE existing_exception.doctor_id = $1
       AND existing_exception.exception_date BETWEEN $2::date AND $3::date
       AND existing_exception.removed_at IS NULL
     LIMIT 1`,
    [range.doctorId, range.startDate, range.endDate],
  )

  if (result.rowCount > 0) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_OVERLAP')
  }
}

async function assertNoBookedExceptionRangeConflict(client, range) {
  const result = await client.query(
    `SELECT COUNT(*) FILTER (WHERE booked OR reserved)::int AS conflict_count,
            bool_or(reserved) AS includes_reservations
     FROM (
       SELECT EXISTS (SELECT 1 FROM appointments appointment
                WHERE appointment.slot_id = slot.id AND appointment.status = 'booked') AS booked,
              EXISTS (SELECT 1 FROM booking_payments
                WHERE slot_id = slot.id AND ${heldBookingPayment}) AS reserved
       FROM slots slot JOIN availability_blocks block ON block.id = slot.availability_block_id
       WHERE block.doctor_id = $1
         AND (slot.start_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2::date AND $3::date
     ) conflicts`,
    [range.doctorId, range.startDate, range.endDate],
  )
  const conflictCount = Number(result.rows[0].conflict_count)

  if (conflictCount > 0) {
    throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_BOOKED_CONFLICT', {
      conflictCount,
      ...(result.rows[0].includes_reservations ? { includesReservations: true } : {}),
    })
  }
}

async function materializeRule(client, rule, now) {
  const { materializedThrough, occurrences } = occurrencesForRule(rule, now)
  await assertNoActiveRuleOverlap(client, rule, rule.id)

  for (const occurrence of occurrences) {
    await assertNoSlotOverlap(client, rule.doctorId, occurrence, rule.id)
  }

  const materialized = []
  for (const occurrence of occurrences) {
    const blockResult = await client.query(
      `INSERT INTO availability_blocks (
         doctor_id, start_at, end_at, effective_fee, recurring_rule_id
       ) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (recurring_rule_id, start_at)
         WHERE recurring_rule_id IS NOT NULL
         DO NOTHING
       RETURNING id, doctor_id, start_at, end_at, effective_fee, recurring_rule_id,
         created_at, updated_at`,
      [rule.doctorId, occurrence.startAt, occurrence.endAt, rule.fee, rule.id],
    )
    const block = blockResult.rows[0]
    if (!block) continue

    const slotsResult = await client.query(
      `INSERT INTO slots (availability_block_id, start_at, end_at)
       SELECT $1, slot_start, slot_start + interval '30 minutes'
       FROM generate_series(
         $2::timestamptz,
         $3::timestamptz - interval '30 minutes',
         interval '30 minutes'
       ) AS slot_start
       RETURNING id, availability_block_id, start_at, end_at, is_active, created_at`,
      [block.id, occurrence.startAt, occurrence.endAt],
    )
    materialized.push({ block, slots: slotsResult.rows })
  }

  const updateResult = await client.query(
    `UPDATE recurring_availability_rules
     SET materialized_through = GREATEST(
           COALESCE(materialized_through, $3::date),
           $3::date
         ),
         updated_at = current_timestamp
     WHERE id = $1
       AND doctor_id = $2
     RETURNING id, doctor_id, weekdays, start_time, end_time, starts_on, ends_on,
       effective_fee, status, materialized_through, created_at, updated_at`,
    [rule.id, rule.doctorId, materializedThrough],
  )

  return {
    rule: recurringRuleFromRow(updateResult.rows[0]),
    materialized,
  }
}

export function createAvailabilityRepository(databaseProvider = getPool) {
  return {
    async listForDoctor(doctorId, now) {
      const result = await databaseProvider().query(
        `SELECT
           u.is_enabled,
           verification.status AS verification_status,
           block.id AS block_id,
           block.start_at AS block_start_at,
           block.end_at AS block_end_at,
           block.recurring_rule_id,
           COALESCE(block.effective_fee, profile.default_fee) AS effective_fee,
           slot.id AS slot_id,
           slot.start_at AS slot_start_at,
           slot.end_at AS slot_end_at,
           slot.is_active AS slot_is_active,
           EXISTS (
             SELECT 1
             FROM appointments appointment
             WHERE appointment.slot_id = slot.id
               AND appointment.status = 'booked'
           ) AS slot_is_booked,
           EXISTS (SELECT 1 FROM booking_payments
             WHERE slot_id = slot.id AND ${heldBookingPayment}) AS slot_is_reserved,
           ${listedSlotExceptionSql} AS slot_is_exception_blocked,
           EXISTS (
             SELECT 1
             FROM appointments appointment_history
             WHERE appointment_history.slot_id = slot.id
           ) AS slot_has_appointment_history,
           EXISTS (SELECT 1 FROM booking_payments WHERE slot_id = slot.id) AS slot_has_payment_history
         FROM users u
         JOIN doctor_profiles profile ON profile.user_id = u.id
         LEFT JOIN doctor_verifications verification ON verification.doctor_id = u.id
         LEFT JOIN availability_blocks block
           ON block.doctor_id = u.id
          AND block.end_at > $2
         LEFT JOIN slots slot ON slot.availability_block_id = block.id
         WHERE u.id = $1
           AND u.role = 'doctor'
         ORDER BY block.start_at ASC, block.id ASC, slot.start_at ASC, slot.id ASC`,
        [doctorId, now],
      )

      const doctor = result.rows[0]
      if (doctor && !doctor.is_enabled) {
        throw new AvailabilityDataError('ACCOUNT_DISABLED')
      }
      if (!doctor || doctor.verification_status !== 'approved') {
        throw new AvailabilityDataError('DOCTOR_NOT_APPROVED')
      }

      return result.rows.filter(row => row.block_id !== null)
    },

    async listRecurringForDoctor(doctorId) {
      const client = await databaseProvider().connect()
      let result
      try {
        result = await client.query(
          `SELECT
           u.is_enabled,
           verification.status AS verification_status,
           recurring_rule.id AS rule_id,
           recurring_rule.weekdays,
           recurring_rule.start_time,
           recurring_rule.end_time,
           recurring_rule.starts_on,
           recurring_rule.ends_on,
           recurring_rule.effective_fee,
           recurring_rule.status,
           recurring_rule.materialized_through,
           recurring_rule.created_at,
           recurring_rule.updated_at,
           (
             SELECT COUNT(*)::int
             FROM availability_blocks block
             WHERE block.recurring_rule_id = recurring_rule.id
           ) AS materialized_occurrence_count
         FROM users u
         JOIN doctor_profiles profile ON profile.user_id = u.id
         LEFT JOIN doctor_verifications verification ON verification.doctor_id = u.id
         LEFT JOIN recurring_availability_rules recurring_rule ON recurring_rule.doctor_id = u.id
         WHERE u.id = $1
           AND u.role = 'doctor'
         ORDER BY
           CASE WHEN recurring_rule.status = 'active' THEN 0 ELSE 1 END,
           recurring_rule.created_at DESC NULLS LAST,
           recurring_rule.id DESC NULLS LAST`,
          [doctorId],
        )
      } finally {
        client.release()
      }

      const doctor = result.rows[0]
      if (doctor && !doctor.is_enabled) {
        throw new AvailabilityDataError('ACCOUNT_DISABLED')
      }
      if (!doctor || doctor.verification_status !== 'approved') {
        throw new AvailabilityDataError('DOCTOR_NOT_APPROVED')
      }

      return result.rows
        .filter(row => row.rule_id !== null)
        .map(row => ({
          ...recurringRuleFromRow({
            ...row,
            id: row.rule_id,
            doctor_id: doctorId,
          }),
          materializedOccurrenceCount: Number(row.materialized_occurrence_count),
        }))
    },

    async listExceptions({ doctorId }, now = new Date()) {
      const client = await databaseProvider().connect()
      let result
      try {
        result = await client.query(
          `WITH active_group_bounds AS (
             SELECT doctor_id, exception_group_id,
               MIN(exception_date) AS range_start_date,
               MAX(exception_date) AS range_end_date
             FROM availability_exceptions
             WHERE doctor_id = $1
               AND exception_group_id IS NOT NULL
               AND removed_at IS NULL
             GROUP BY doctor_id, exception_group_id
           )
           SELECT
             u.is_enabled,
             verification.status AS verification_status,
             availability_exception.id AS exception_id,
             availability_exception.doctor_id,
             availability_exception.exception_date,
             availability_exception.all_day,
             availability_exception.start_time,
             availability_exception.end_time,
             availability_exception.exception_group_id,
             active_group_bounds.range_start_date,
             active_group_bounds.range_end_date,
             availability_exception.created_at
           FROM users u
           JOIN doctor_profiles profile ON profile.user_id = u.id
           LEFT JOIN doctor_verifications verification ON verification.doctor_id = u.id
           LEFT JOIN availability_exceptions availability_exception
             ON availability_exception.doctor_id = u.id
            AND availability_exception.removed_at IS NULL
            AND availability_exception.exception_date >=
              ($2::timestamptz AT TIME ZONE 'Asia/Kolkata')::date
           LEFT JOIN active_group_bounds
             ON active_group_bounds.doctor_id = availability_exception.doctor_id
            AND active_group_bounds.exception_group_id = availability_exception.exception_group_id
           WHERE u.id = $1
             AND u.role = 'doctor'
           ORDER BY availability_exception.exception_date,
             availability_exception.start_time NULLS FIRST,
             availability_exception.id`,
          [doctorId, now],
        )
      } finally {
        client.release()
      }

      const doctor = result.rows[0]
      if (doctor && !doctor.is_enabled) {
        throw new AvailabilityDataError('ACCOUNT_DISABLED')
      }
      if (!doctor || doctor.verification_status !== 'approved') {
        throw new AvailabilityDataError('DOCTOR_NOT_APPROVED')
      }

      return result.rows
        .filter(row => row.exception_id !== null)
        .map(row => exceptionFromRow({ ...row, id: row.exception_id }))
    },

    async listRecurringRulesForExtension(now = new Date()) {
      const client = await databaseProvider().connect()
      try {
        const result = await client.query(
          `WITH horizon AS (
             SELECT (($1::timestamptz AT TIME ZONE 'Asia/Kolkata')::date + 90) AS target_date
           )
           SELECT
             recurring_rule.id AS rule_id,
             recurring_rule.doctor_id,
             recurring_rule.materialized_through,
             recurring_rule.ends_on,
             LEAST(
               COALESCE(recurring_rule.ends_on, horizon.target_date),
               horizon.target_date
             ) AS target_through,
             recurring_rule.materialized_through IS NULL
               OR recurring_rule.materialized_through < LEAST(
                 COALESCE(recurring_rule.ends_on, horizon.target_date),
                 horizon.target_date
               ) AS needs_extension
           FROM recurring_availability_rules recurring_rule
           CROSS JOIN horizon
           WHERE recurring_rule.status = 'active'
           ORDER BY recurring_rule.doctor_id, recurring_rule.id`,
          [now],
        )
        return result.rows
      } finally {
        client.release()
      }
    },

    async create({ doctorId, startAt, endAt, fee }) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)

        await assertNoActiveExceptionConflict(client, doctorId, { startAt, endAt })

        const localStart = indiaDateTime(startAt)
        const localEnd = indiaDateTime(endAt)
        await assertNoActiveRuleOverlap(client, {
          doctorId,
          weekdays: [isoWeekday(localStart.date)],
          startTime: localStart.time,
          endTime: localEnd.time,
          startsOn: localStart.date,
          endsOn: localStart.date,
        })

        await assertNoSlotOverlap(client, doctorId, { startAt, endAt })

        const blockResult = await client.query(
          `INSERT INTO availability_blocks (doctor_id, start_at, end_at, effective_fee)
           VALUES ($1, $2, $3, $4)
           RETURNING id, doctor_id, start_at, end_at, effective_fee, created_at, updated_at`,
          [doctorId, startAt, endAt, fee],
        )
        const block = blockResult.rows[0]

        const slotsResult = await client.query(
          `INSERT INTO slots (availability_block_id, start_at, end_at)
           SELECT $1, slot_start, slot_start + interval '30 minutes'
           FROM generate_series(
             $2::timestamptz,
             $3::timestamptz - interval '30 minutes',
             interval '30 minutes'
           ) AS slot_start
           RETURNING id, availability_block_id, start_at, end_at, is_active, created_at`,
          [block.id, startAt, endAt],
        )

        return { block, slots: slotsResult.rows }
      })
    },

    async createException(input, now = new Date()) {
      const exception = exceptionInput(input)
      try {
        return await withTransaction(databaseProvider, async client => {
          await lockDoctorForAvailability(client, exception.doctorId)
          assertExceptionIsNotPast(exception, now)
          await assertNoActiveExceptionOverlap(client, exception)
          await assertNoBookedExceptionConflict(client, exception)

          const result = await client.query(
            `INSERT INTO availability_exceptions (
               doctor_id, exception_date, all_day, start_time, end_time
             ) VALUES ($1, $2, $3, $4, $5)
             RETURNING id, doctor_id, exception_date, all_day, start_time, end_time,
               created_at`,
            [
              exception.doctorId,
              exception.date,
              exception.allDay,
              exception.startTime,
              exception.endTime,
            ],
          )

          return exceptionFromRow(result.rows[0])
        })
      } catch (error) {
        if (
          error?.code === '23505'
          && [
            'availability_exceptions_active_all_day_unique',
            'availability_exceptions_active_partial_unique',
          ].includes(error.constraint)
        ) {
          throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_OVERLAP')
        }
        throw error
      }
    },

    async createExceptionRange(input, now = new Date()) {
      const range = exceptionRangeInput(input)
      try {
        return await withTransaction(databaseProvider, async client => {
          await lockDoctorForAvailability(client, range.doctorId)
          assertExceptionRange(range, now)
          await assertNoActiveExceptionRangeOverlap(client, range)
          await assertNoBookedExceptionRangeConflict(client, range)

          const rangeId = randomUUID()
          await client.query(
            `INSERT INTO availability_exceptions (
               doctor_id, exception_date, all_day, start_time, end_time,
               exception_group_id
             )
             SELECT $1, exception_date::date, TRUE, NULL, NULL, $4::uuid
             FROM generate_series(
               $2::date,
               $3::date,
               interval '1 day'
             ) AS exception_date`,
            [range.doctorId, range.startDate, range.endDate, rangeId],
          )

          return {
            rangeId,
            startDate: range.startDate,
            endDate: range.endDate,
            allDay: true,
          }
        })
      } catch (error) {
        if (
          error?.code === '23505'
          && error.constraint === 'availability_exceptions_active_all_day_unique'
        ) {
          throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_OVERLAP')
        }
        throw error
      }
    },

    async createRecurring(input, now = new Date()) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, input.doctorId)
        const rule = {
          doctorId: input.doctorId,
          weekdays: canonicalWeekdays(input.weekdays),
          startTime: clockTime(input.startTime),
          endTime: clockTime(input.endTime),
          startsOn: calendarDate(input.startsOn),
          endsOn: input.endsOn == null ? null : calendarDate(input.endsOn),
          fee: input.fee ?? null,
        }

        if (!hasFutureOccurrence(rule, now)) {
          throw new AvailabilityDataError('RECURRING_AVAILABILITY_IN_PAST')
        }

        await assertNoActiveRuleOverlap(client, rule)
        const { occurrences } = occurrencesForRule(rule, now)
        for (const occurrence of occurrences) {
          await assertNoSlotOverlap(client, rule.doctorId, occurrence)
        }

        const ruleResult = await client.query(
          `INSERT INTO recurring_availability_rules (
             doctor_id, weekdays, start_time, end_time, starts_on, ends_on, effective_fee
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, doctor_id, weekdays, start_time, end_time, starts_on, ends_on,
             effective_fee, status, materialized_through, created_at, updated_at`,
          [
            rule.doctorId,
            rule.weekdays,
            rule.startTime,
            rule.endTime,
            rule.startsOn,
            rule.endsOn,
            rule.fee,
          ],
        )

        return materializeRule(client, recurringRuleFromRow(ruleResult.rows[0]), now)
      })
    },

    async materializeRecurring({ doctorId, ruleId }, now = new Date()) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)
        const ruleResult = await client.query(
          `SELECT id, doctor_id, weekdays, start_time, end_time, starts_on, ends_on,
             effective_fee, status, materialized_through, created_at, updated_at
           FROM recurring_availability_rules
           WHERE id = $1
             AND doctor_id = $2
             AND status = 'active'
           FOR UPDATE`,
          [ruleId, doctorId],
        )
        if (!ruleResult.rows[0]) {
          throw new AvailabilityDataError('RECURRING_AVAILABILITY_RULE_NOT_FOUND')
        }

        return materializeRule(client, recurringRuleFromRow(ruleResult.rows[0]), now)
      })
    },

    async stopRecurring({ doctorId, ruleId, now = new Date() }) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)

        const ruleResult = await client.query(
          `SELECT id, status
           FROM recurring_availability_rules
           WHERE id = $1
             AND doctor_id = $2
           FOR UPDATE`,
          [ruleId, doctorId],
        )
        if (!ruleResult.rows[0]) {
          throw new AvailabilityDataError('RECURRING_AVAILABILITY_RULE_NOT_FOUND')
        }

        await client.query(
          `UPDATE recurring_availability_rules
           SET status = 'stopped', updated_at = current_timestamp
           WHERE id = $1
             AND doctor_id = $2
             AND status = 'active'`,
          [ruleId, doctorId],
        )

        await client.query(
          `SELECT block.id
           FROM availability_blocks block
           WHERE block.recurring_rule_id = $1
             AND block.doctor_id = $2
           ORDER BY block.id
           FOR UPDATE OF block`,
          [ruleId, doctorId],
        )
        await client.query(
          `SELECT slot.id
           FROM slots slot
           JOIN availability_blocks block ON block.id = slot.availability_block_id
           WHERE block.recurring_rule_id = $1
             AND block.doctor_id = $2
           ORDER BY slot.id
           FOR UPDATE OF slot`,
          [ruleId, doctorId],
        )

        const holds = await client.query(
          `SELECT 1 FROM booking_payments
           WHERE ${heldBookingPayment} AND slot_id IN (
             SELECT slot.id FROM slots slot JOIN availability_blocks block ON block.id = slot.availability_block_id
             WHERE block.recurring_rule_id = $1 AND block.doctor_id = $2 AND slot.end_at > $3
           ) LIMIT 1`,
          [ruleId, doctorId, now],
        )
        if (holds.rowCount > 0) throw new AvailabilityDataError('AVAILABILITY_BLOCK_PROTECTED')

        await client.query(
          `UPDATE slots slot
           SET is_active = FALSE
           FROM availability_blocks block
           WHERE block.id = slot.availability_block_id
             AND block.recurring_rule_id = $1
             AND block.doctor_id = $2
             AND slot.end_at > $3`,
          [ruleId, doctorId, now],
        )

        await client.query(
          `DELETE FROM slots slot
           USING availability_blocks block
           WHERE block.id = slot.availability_block_id
             AND block.recurring_rule_id = $1
             AND block.doctor_id = $2
             AND block.start_at > $3
             AND NOT EXISTS (
               SELECT 1
               FROM appointments appointment
               JOIN slots history_slot ON history_slot.id = appointment.slot_id
               WHERE history_slot.availability_block_id = block.id
             )
             AND NOT EXISTS (
               SELECT 1 FROM booking_payments WHERE slot_id = slot.id
             )`,
          [ruleId, doctorId, now],
        )

        await client.query(
          `DELETE FROM availability_blocks block
           WHERE block.recurring_rule_id = $1
             AND block.doctor_id = $2
             AND block.start_at > $3
             AND NOT EXISTS (
               SELECT 1
               FROM slots slot
               WHERE slot.availability_block_id = block.id
             )`,
          [ruleId, doctorId, now],
        )
      })
    },

    async remove({ doctorId, blockId, now }) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)

        await client.query(
          `SELECT slot.id
           FROM slots slot
           JOIN availability_blocks block ON block.id = slot.availability_block_id
           WHERE block.id = $1
             AND block.doctor_id = $2
           ORDER BY slot.id
           FOR UPDATE OF slot`,
          [blockId, doctorId],
        )

        const blockResult = await client.query(
          `SELECT id, start_at
           FROM availability_blocks
           WHERE id = $1
             AND doctor_id = $2
           FOR UPDATE`,
          [blockId, doctorId],
        )
        const block = blockResult.rows[0]

        if (!block) {
          throw new AvailabilityDataError('AVAILABILITY_BLOCK_NOT_FOUND')
        }

        if (new Date(block.start_at) <= now) {
          throw new AvailabilityDataError('AVAILABILITY_BLOCK_NOT_DELETABLE')
        }

        const appointmentResult = await client.query(
          `SELECT 1
           FROM appointments appointment
           JOIN slots slot ON slot.id = appointment.slot_id
           WHERE slot.availability_block_id = $1
           UNION ALL
           SELECT 1 FROM booking_payments
           JOIN slots slot ON slot.id = booking_payments.slot_id
           WHERE slot.availability_block_id = $1
           LIMIT 1`,
          [blockId],
        )

        if (appointmentResult.rowCount > 0) {
          throw new AvailabilityDataError('AVAILABILITY_BLOCK_PROTECTED')
        }

        await client.query('DELETE FROM slots WHERE availability_block_id = $1', [blockId])
        await client.query(
          'DELETE FROM availability_blocks WHERE id = $1 AND doctor_id = $2',
          [blockId, doctorId],
        )
      })
    },

    async removeException({ doctorId, exceptionId }, now = new Date()) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)

        const ownedResult = await client.query(
          `SELECT id, doctor_id, exception_date, all_day, start_time, end_time,
             exception_group_id,
             created_at, removed_at
           FROM availability_exceptions
           WHERE id = $1
             AND doctor_id = $2
           FOR UPDATE`,
          [exceptionId, doctorId],
        )
        const owned = ownedResult.rows[0]
        if (!owned) {
          throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_NOT_FOUND')
        }

        if (owned.exception_group_id !== null) {
          throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_RANGE_REQUIRED')
        }

        if (owned.removed_at !== null) {
          return { exception: exceptionFromRow(owned), removed: false }
        }

        const result = await client.query(
          `UPDATE availability_exceptions
           SET removed_at = $3
           WHERE id = $1
             AND doctor_id = $2
             AND removed_at IS NULL
           RETURNING id, doctor_id, exception_date, all_day, start_time, end_time,
             created_at`,
          [exceptionId, doctorId, now],
        )

        return { exception: exceptionFromRow(result.rows[0]), removed: true }
      })
    },

    async removeExceptionRange({ doctorId, rangeId }, now = new Date()) {
      return withTransaction(databaseProvider, async client => {
        await lockDoctorForAvailability(client, doctorId)

        const ownedResult = await client.query(
          `SELECT id
           FROM availability_exceptions
           WHERE doctor_id = $1
             AND exception_group_id = $2::uuid
           ORDER BY id
           FOR UPDATE`,
          [doctorId, rangeId],
        )
        if (ownedResult.rowCount === 0) {
          throw new AvailabilityDataError('AVAILABILITY_EXCEPTION_NOT_FOUND')
        }

        const result = await client.query(
          `UPDATE availability_exceptions
           SET removed_at = $3
           WHERE doctor_id = $1
             AND exception_group_id = $2::uuid
             AND removed_at IS NULL
           RETURNING id`,
          [doctorId, rangeId, now],
        )

        return { removed: result.rowCount > 0 }
      })
    },
  }
}

export const availabilityRepository = createAvailabilityRepository()
