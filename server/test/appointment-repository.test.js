import { describe, expect, it, vi } from 'vitest'
import {
  AppointmentDataError,
  createAppointmentRepository,
} from '../src/data-access/appointment.repository.js'

const validSlot = {
  id: 101,
  start_at: '2030-01-01T09:00:00.000Z',
  end_at: '2030-01-01T09:30:00.000Z',
  is_active: true,
  is_future: true,
  doctor_id: 10,
  effective_fee: '0.00',
  default_fee: '0.00',
  doctor_name: 'Dr. Aditi Sharma',
  doctor_is_enabled: true,
  verification_status: 'approved',
  is_booked: false,
}

const appointmentRow = {
  id: 1000,
  patient_id: 1,
  slot_id: 101,
  status: 'booked',
  fee_snapshot: '0.00',
  patient_name: 'Ananya Rao',
  doctor_id: 10,
  doctor_name: 'Dr. Aditi Sharma',
  start_at: validSlot.start_at,
  end_at: validSlot.end_at,
  specializations: [{ id: 1, name: 'General Medicine' }],
  created_at: '2029-12-01T09:00:00.000Z',
  updated_at: '2029-12-01T09:00:00.000Z',
}

function databaseWith(query) {
  let lockedSlot
  const client = {
    async query(sql, parameters) {
      if (sql.includes('AS is_reserved')) {
        return { rows: [{ is_future: lockedSlot?.is_future, is_booked: lockedSlot?.is_booked ?? false, is_reserved: lockedSlot?.is_reserved ?? false }] }
      }
      const result = await query(sql, parameters)
      if (sql.includes('FOR UPDATE OF s, ab, dp, doctor_user, verification')) lockedSlot = result.rows[0]
      return result
    },
    release: vi.fn(),
  }
  return { client, database: { connect: vi.fn().mockResolvedValue(client) } }
}

function normalizeSql(sql) {
  return sql.replace(/\s+/g, ' ').trim()
}

const sharedAvailabilityLockSql = normalizeSql(`SELECT pg_advisory_xact_lock_shared(
  hashtextextended('medreach:doctor-availability:' || $1::text, 0)
)`)

describe('appointment repository transactions', () => {
  it('locks scheduling records, inserts notifications and commits a booking', async () => {
    const statements = []
    const calls = []
    const { client, database } = databaseWith(vi.fn(async (sql, parameters) => {
      statements.push(sql)
      calls.push({ sql: normalizeSql(sql), parameters })
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM slots s')) return { rows: [validSlot] }
      if (sql.includes('INSERT INTO appointments')) return { rows: [{ id: 1000 }] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [] }
      if (sql.includes('FROM appointments a')) return { rows: [appointmentRow] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    const result = await repository.book({ patientId: 1, patientName: 'Ananya Rao', slotId: 101 })

    expect(result).toEqual(appointmentRow)
    expect(statements[0]).toBe('BEGIN')
    const advisoryLock = calls.findIndex(call => call.sql === sharedAvailabilityLockSql)
    const slotRowLock = calls.findIndex(call => call.sql.includes('FOR UPDATE OF s, ab, dp, doctor_user, verification'))
    const appointmentInsert = calls.findIndex(call => call.sql.startsWith('INSERT INTO appointments'))
    expect(calls[advisoryLock].parameters).toEqual([10])
    expect(advisoryLock).toBeGreaterThan(calls.findIndex(call => call.sql.startsWith('SELECT ab.doctor_id')))
    expect(advisoryLock).toBeLessThan(slotRowLock)
    expect(slotRowLock).toBeLessThan(appointmentInsert)
    expect(calls[slotRowLock].sql).toContain('availability_exception.removed_at IS NULL')
    expect(calls[slotRowLock].sql).toContain("s.start_at AT TIME ZONE 'Asia/Kolkata'")
    expect(statements.filter(sql => sql.includes('INSERT INTO notifications'))).toHaveLength(2)
    expect(statements.at(-1)).toBe('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rolls back and maps the database unique constraint to SLOT_UNAVAILABLE', async () => {
    const statements = []
    const uniqueError = Object.assign(new Error('unique violation'), {
      code: '23505',
      constraint: 'appointments_booked_slot_unique',
    })
    const { client, database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM slots s')) return { rows: [validSlot] }
      if (sql.includes('INSERT INTO appointments')) throw uniqueError
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.book({ patientId: 1, patientName: 'Ananya Rao', slotId: 101 }))
      .rejects.toMatchObject({ name: 'AppointmentDataError', code: 'SLOT_UNAVAILABLE' })
    expect(statements).toContain('ROLLBACK')
    expect(statements).not.toContain('COMMIT')
    expect(client.release).toHaveBeenCalledOnce()
  })

  it('rejects an exception-covered slot as the existing SLOT_UNAVAILABLE contract', async () => {
    const statements = []
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT ab.doctor_id')) return { rows: [{ doctor_id: 10 }] }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM slots s')) {
        return { rows: [{ ...validSlot, is_exception_blocked: true }] }
      }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.book({ patientId: 1, patientName: 'Ananya Rao', slotId: 101 }))
      .rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(statements.some(sql => sql.includes('INSERT INTO appointments'))).toBe(false)
    expect(statements.at(-1)).toBe('ROLLBACK')
  })

  it('rolls back a reschedule before changing the old appointment when the new slot fails validation', async () => {
    const statements = []
    const calls = []
    const lockedAppointment = {
      id: 1000,
      patient_id: 1,
      slot_id: 101,
      status: 'booked',
      is_future: true,
      start_at: validSlot.start_at,
      end_at: validSlot.end_at,
      doctor_id: 10,
      patient_name: 'Ananya Rao',
      doctor_name: 'Dr. Aditi Sharma',
    }
    const { database } = databaseWith(vi.fn(async (sql, parameters) => {
      statements.push(sql)
      calls.push({ sql: normalizeSql(sql), parameters })
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT a.patient_id, ab.doctor_id')) {
        return { rows: [{ patient_id: 1, doctor_id: 10 }] }
      }
      if (sql.includes('FROM appointments a') && sql.includes('FOR UPDATE OF a')) return { rows: [lockedAppointment] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM slots s')) return { rows: [{ ...validSlot, id: 103, is_active: false }] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.reschedule({ appointmentId: 1000, patientId: 1, slotId: 103 }))
      .rejects.toBeInstanceOf(AppointmentDataError)
    expect(statements).toContain('ROLLBACK')
    expect(statements.some(sql => sql.includes("SET status = 'rescheduled'"))).toBe(false)
    const advisoryLocks = calls.filter(call => call.sql === sharedAvailabilityLockSql)
    const advisoryLock = calls.findIndex(call => call.sql === sharedAvailabilityLockSql)
    const appointmentRowLock = calls.findIndex(call => call.sql.includes('FOR UPDATE OF a, s, ab'))
    const slotRowLock = calls.findIndex(call => call.sql.includes('FOR UPDATE OF s, ab, dp, doctor_user, verification'))
    expect(advisoryLocks.map(call => call.parameters)).toEqual([[10]])
    expect(advisoryLock).toBeLessThan(appointmentRowLock)
    expect(advisoryLock).toBeLessThan(slotRowLock)
  })

  it('locks both Doctors in ascending order before a cross-Doctor reschedule row lock', async () => {
    const calls = []
    const lockedAppointment = {
      ...appointmentRow,
      doctor_id: 20,
      is_future: true,
    }
    let slotDoctorLookupCount = 0
    const { database } = databaseWith(vi.fn(async (sql, parameters) => {
      calls.push({ sql: normalizeSql(sql), parameters })
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT a.patient_id, ab.doctor_id')) {
        return { rows: [{ patient_id: 1, doctor_id: 20 }] }
      }
      if (sql.includes('SELECT ab.doctor_id') && !sql.includes('FOR UPDATE')) {
        slotDoctorLookupCount += 1
        return { rows: [{ doctor_id: 10 }] }
      }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM appointments a') && sql.includes('FOR UPDATE OF a')) {
        return { rows: [lockedAppointment] }
      }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes('FROM slots s')) return { rows: [{ ...validSlot, is_active: false }] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.reschedule({ appointmentId: 1000, patientId: 1, slotId: 101 }))
      .rejects.toBeInstanceOf(AppointmentDataError)

    const advisoryLocks = calls.filter(call => call.sql === sharedAvailabilityLockSql)
    const firstRowLock = calls.findIndex(call => call.sql.includes('FOR UPDATE'))
    expect(slotDoctorLookupCount).toBe(1)
    expect(advisoryLocks.map(call => call.parameters)).toEqual([[10], [20]])
    expect(calls.indexOf(advisoryLocks[0])).toBeLessThan(firstRowLock)
    expect(calls.indexOf(advisoryLocks[1])).toBeLessThan(firstRowLock)
  })

  it('leaves the original appointment unchanged when the target is exception-covered', async () => {
    const statements = []
    const lockedAppointment = {
      ...appointmentRow,
      is_future: true,
    }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('SELECT a.patient_id, ab.doctor_id')) {
        return { rows: [{ patient_id: 1, doctor_id: 10 }] }
      }
      if (sql.includes('SELECT ab.doctor_id') && !sql.includes('FOR UPDATE')) {
        return { rows: [{ doctor_id: 10 }] }
      }
      if (sql.includes('pg_advisory_xact_lock_shared')) return { rows: [{}] }
      if (sql.includes('FROM appointments a') && sql.includes('FOR UPDATE OF a')) {
        return { rows: [lockedAppointment] }
      }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes('FROM slots s')) {
        return { rows: [{ ...validSlot, id: 102, is_exception_blocked: true }] }
      }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.reschedule({ appointmentId: 1000, patientId: 1, slotId: 102 }))
      .rejects.toMatchObject({ code: 'SLOT_UNAVAILABLE' })
    expect(statements.some(sql => sql.includes("SET status = 'rescheduled'"))).toBe(false)
    expect(statements.some(sql => sql.includes('INSERT INTO appointments'))).toBe(false)
    expect(statements.at(-1)).toBe('ROLLBACK')
  })

  it('allows an assigned Doctor to cancel an unresolved booking after the slot ends', async () => {
    const statements = []
    const cancelled = { ...appointmentRow, status: 'cancelled' }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes("SET status = 'cancelled'")) return { rows: [] }
      if (sql.includes('UPDATE booking_payments')) return { rows: [] }
      if (sql.includes('UPDATE slots SET is_active = FALSE')) return { rows: [] }
      if (sql.includes('INSERT INTO notifications')) return { rows: [] }
      if (sql.includes('FROM appointments a')) return { rows: [cancelled] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    const result = await repository.cancel({
      appointmentId: 1000,
      actorId: 10,
      actorRole: 'doctor',
      reason: 'Emergency',
      now: new Date('2030-01-01T10:00:00.000Z'),
    })

    expect(result.status).toBe('cancelled')
    expect(statements.some(sql => sql.includes('FOR UPDATE OF a'))).toBe(true)
    expect(statements.some(sql => sql.includes('INSERT INTO notifications'))).toBe(true)
    expect(statements.at(-1)).toBe('COMMIT')
  })

  it('locks the appointment and preserves the first Ready timestamp', async () => {
    const statements = []
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes('SET ready_at = COALESCE')) return { rows: [] }
      if (sql.includes('FROM appointments a')) return { rows: [{ ...appointmentRow, ready_at: '2030-01-01T08:45:00.000Z' }] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await repository.markReady({ appointmentId: 1000, patientId: 1, now: new Date('2030-01-01T08:45:00.000Z') })

    expect(statements.some(sql => sql.includes('FOR UPDATE OF a, s, ab'))).toBe(true)
    expect(statements.some(sql => sql.includes('ready_at = COALESCE(ready_at, $2)'))).toBe(true)
    expect(statements.at(-1)).toBe('COMMIT')
  })

  it('creates a Consultation only after locking the appointment', async () => {
    const statements = []
    const locked = { ...appointmentRow, room_opened_at: '2030-01-01T08:55:00.000Z' }
    const begun = { ...locked, consultation_id: 44, consultation_started_at: '2030-01-01T08:55:00.000Z' }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [locked] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes('INSERT INTO consultations')) return { rows: [] }
      if (sql.includes('FROM appointments a')) return { rows: [begun] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    const result = await repository.beginConsultation({ appointmentId: 1000, doctorId: 10, now: new Date('2030-01-01T08:55:00.000Z') })

    expect(result.consultation_id).toBe(44)
    expect(statements.indexOf('BEGIN')).toBeLessThan(statements.findIndex(sql => sql.includes('INSERT INTO consultations')))
    expect(statements.findIndex(sql => sql.includes('FOR UPDATE OF a'))).toBeLessThan(statements.findIndex(sql => sql.includes('INSERT INTO consultations')))
  })

  it('records no-show and its Patient notification in one transaction', async () => {
    const statements = []
    const resolved = { ...appointmentRow, status: 'no_show', no_show_marked_at: '2030-01-01T09:15:00.000Z' }
    const { database } = databaseWith(vi.fn(async (sql, parameters) => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      if (sql.includes("SET status = 'no_show'")) return { rows: [] }
      if (sql.includes('INSERT INTO notifications')) {
        expect(parameters[0]).toBe(1)
        expect(parameters[1]).toBe('appointment_no_show')
        expect(parameters[2]).toContain('Dr. Aditi Sharma')
        return { rows: [] }
      }
      if (sql.includes('FROM appointments a')) return { rows: [resolved] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await repository.markNoShow({ appointmentId: 1000, doctorId: 10, now: new Date('2030-01-01T09:15:00.000Z') })

    expect(statements.some(sql => sql.includes('INSERT INTO consultations'))).toBe(false)
    expect(statements.filter(sql => sql.includes('INSERT INTO notifications'))).toHaveLength(1)
    expect(statements.at(-1)).toBe('COMMIT')
  })

  it('finishes Consultation and appointment atomically and rolls back on failure', async () => {
    const statements = []
    const failure = new Error('appointment update failed')
    const activeConsultation = { id: 44, appointment_id: 1000, started_at: '2030-01-01T08:55:00.000Z', finished_at: null }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations')) return { rows: [activeConsultation] }
      if (sql.includes('UPDATE consultations')) return { rows: [] }
      if (sql.includes("SET status = 'completed'")) throw failure
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.finishConsultation({ appointmentId: 1000, doctorId: 10, now: new Date('2030-01-01T10:00:00.000Z') }))
      .rejects.toBe(failure)
    expect(statements.some(sql => sql.includes('UPDATE consultations'))).toBe(true)
    expect(statements).toContain('ROLLBACK')
    expect(statements).not.toContain('COMMIT')
  })

  it('rolls back notes, follow-up, and medicine replacement when a prescription insert fails', async () => {
    const statements = []
    const failure = new Error('prescription insert failed')
    const activeConsultation = { id: 44, appointment_id: 1000, started_at: '2030-01-01T08:55:00.000Z', finished_at: null }
    const { database } = databaseWith(vi.fn(async (sql, parameters) => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations') && sql.includes('FOR UPDATE')) return { rows: [activeConsultation] }
      if (sql.includes('UPDATE consultations')) {
        expect(parameters).toEqual([1000, 'New notes', 2, 'weeks'])
        return { rows: [] }
      }
      if (sql.startsWith('DELETE FROM consultation_prescription_items')) return { rows: [] }
      if (sql.includes('INSERT INTO consultation_prescription_items')) throw failure
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.saveClinicalDraft({
      appointmentId: 1000,
      doctorId: 10,
      draft: {
        notes: 'New notes',
        prescriptionItems: [{ medicineName: 'Medicine A', dosage: '10 mg', frequency: 'Daily', duration: '5 days', instructions: '' }],
        followUp: { interval: 2, unit: 'weeks' },
      },
    })).rejects.toBe(failure)

    expect(statements.some(sql => sql.includes('UPDATE consultations'))).toBe(true)
    expect(statements.some(sql => sql.startsWith('DELETE FROM consultation_prescription_items'))).toBe(true)
    expect(statements).toContain('ROLLBACK')
    expect(statements).not.toContain('COMMIT')
  })

  it('uses the same appointment-then-consultation lock order for Save and Finish', async () => {
    const activeConsultation = { id: 44, appointment_id: 1000, started_at: '2030-01-01T08:55:00.000Z', finished_at: null }
    const clinicalRow = {
      ...activeConsultation,
      notes: '',
      prescription_items: [],
      follow_up_interval: null,
      follow_up_unit: null,
      follow_up_target_at: null,
      appointment_status: 'booked',
      doctor_id: 10,
    }
    const saveStatements = []
    const saveDatabase = databaseWith(vi.fn(async sql => {
      saveStatements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations') && sql.includes('FOR UPDATE')) return { rows: [activeConsultation] }
      if (sql.includes('UPDATE consultations') || sql.startsWith('DELETE FROM consultation_prescription_items')) return { rows: [] }
      if (sql.includes('FROM consultations consultation')) return { rows: [clinicalRow] }
      throw new Error(`Unexpected SQL: ${sql}`)
    })).database
    await createAppointmentRepository(() => saveDatabase).saveClinicalDraft({
      appointmentId: 1000,
      doctorId: 10,
      draft: { notes: '', prescriptionItems: [], followUp: null },
    })

    const appointmentLock = saveStatements.findIndex(sql => sql.includes('FOR UPDATE OF a'))
    const consultationLock = saveStatements.findIndex(sql => sql.includes('FROM consultations') && sql.includes('FOR UPDATE'))
    expect(appointmentLock).toBeGreaterThan(-1)
    expect(appointmentLock).toBeLessThan(consultationLock)
  })

  it('authorizes active-Consultation reconnect after slot end under row locks', async () => {
    const statements = []
    const activeConsultation = { id: 44, appointment_id: 1000, started_at: '2030-01-01T08:55:00.000Z', finished_at: null }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'COMMIT') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [appointmentRow] }
      if (sql.includes('FROM consultations')) return { rows: [activeConsultation] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    const result = await repository.authorizeVideoSession({
      appointmentId: 1000,
      userId: 1,
      userRole: 'patient',
      now: new Date('2030-01-01T10:00:00.000Z'),
    })

    expect(result).toEqual({ appointmentId: 1000 })
    expect(statements.findIndex(sql => sql.includes('FOR UPDATE OF a')))
      .toBeLessThan(statements.findIndex(sql => sql.includes('FROM consultations')))
    expect(statements.at(-1)).toBe('COMMIT')
  })

  it('rejects an unstarted video session at slot end without writing lifecycle state', async () => {
    const statements = []
    const openedAppointment = { ...appointmentRow, room_opened_at: '2030-01-01T08:55:00.000Z' }
    const { database } = databaseWith(vi.fn(async sql => {
      statements.push(sql)
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
      if (sql.includes('FOR UPDATE OF a')) return { rows: [openedAppointment] }
      if (sql.includes('FROM consultations')) return { rows: [] }
      throw new Error(`Unexpected SQL: ${sql}`)
    }))
    const repository = createAppointmentRepository(() => database)

    await expect(repository.authorizeVideoSession({
      appointmentId: 1000,
      userId: 10,
      userRole: 'doctor',
      now: new Date(validSlot.end_at),
    })).rejects.toMatchObject({ code: 'VIDEO_SESSION_UNAVAILABLE' })
    expect(statements.every(sql => !sql.startsWith('UPDATE') && !sql.startsWith('INSERT'))).toBe(true)
    expect(statements).toContain('ROLLBACK')
  })
})
