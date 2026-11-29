import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { createAppointmentRepository } from '../src/data-access/appointment.repository.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'
import { clinicalDraftSchema } from '../src/validation/appointment.schemas.js'

const manual = { medicineName: 'Manual Demo', dosage: 'demo', frequency: 'daily', duration: '3 days', instructions: '' }
const testDatabaseUrl = process.env.TEST_DATABASE_URL
describe.skipIf(!testDatabaseUrl)('clinical catalog PostgreSQL integration', () => {
  let pool, schema, repository, catalog, doctorId, patientId, appointmentId, consultationId, medicine
  beforeAll(async () => {
    assertSafeTestDatabaseUrl(testDatabaseUrl)
    schema = `clinical_catalog_${randomUUID().replaceAll('-', '')}`
    pool = new pg.Pool({ ...createDatabaseConfig({ ...process.env, DATABASE_URL: testDatabaseUrl }), options: `-c search_path=${schema}`, max: 5, statement_timeout: 10000 })
    await assertConnectedTestDatabase(pool)
    await pool.query(`CREATE SCHEMA "${schema}"`)
    const directory = new URL('../migrations/', import.meta.url)
    for (const name of (await readdir(directory)).filter(name => /^\d+_.+\.js$/.test(name)).sort()) {
      const { up } = await import(new URL(name, directory).href)
      const pgm = new MigrationBuilder({ query() { throw new Error('Unexpected query') } }, undefined, false, console)
      up(pgm)
      await pool.query(pgm.getSql())
    }
    repository = createAppointmentRepository(() => pool)
    catalog = createMedicineService(createMedicineRepository(() => pool))
    doctorId = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Demo Doctor','clinical-doctor@example.test','synthetic','doctor') RETURNING id")).rows[0].id
    await pool.query("INSERT INTO doctor_profiles(user_id,qualification) VALUES ($1,'Demo')", [doctorId])
    patientId = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Demo Patient','clinical-patient@example.test','synthetic','patient') RETURNING id")).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)', [patientId])
    const block = (await pool.query("INSERT INTO availability_blocks(doctor_id,start_at,end_at) VALUES ($1,'2030-01-01T09:00Z','2030-01-01T10:00Z') RETURNING id", [doctorId])).rows[0].id
    const slot = (await pool.query("INSERT INTO slots(availability_block_id,start_at,end_at) VALUES ($1,'2030-01-01T09:00Z','2030-01-01T09:30Z') RETURNING id", [block])).rows[0].id
    appointmentId = (await pool.query('INSERT INTO appointments(patient_id,slot_id) VALUES ($1,$2) RETURNING id', [patientId, slot])).rows[0].id
    consultationId = (await pool.query('INSERT INTO consultations(appointment_id,started_at) VALUES ($1,now()) RETURNING id', [appointmentId])).rows[0].id
  }, 30000)
  afterAll(async () => {
    if (!pool) return
    try { await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`) } finally { await pool.end() }
  })
  beforeEach(async () => {
    await pool.query('DELETE FROM consultation_prescription_items')
    await pool.query("UPDATE appointments SET status='booked' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET finished_at=NULL,notes='' WHERE id=$1", [consultationId])
    await pool.query('DELETE FROM medicines')
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'),9007199254740993,false)")
    medicine = await catalog.create({ name: 'Zora Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
  })
  const linked = id => ({ ...manual, medicineName: 'Client spoof', medicineId: id, authorizedQuantity: 10 })
  const draft = items => clinicalDraftSchema.parse({ notes: 'Synthetic notes', prescriptionItems: items, followUp: null })
  const save = items => repository.saveClinicalDraft({ appointmentId, doctorId: Number(doctorId), draft: draft(items) })
  const read = () => repository.getClinicalWorkspace({ appointmentId, userId: Number(doctorId), userRole: 'doctor' })

  it('persists mixed manual and linked items with server-controlled identity and exact bigint strings', async () => {
    await save([manual, linked(medicine.id)])
    const rows = (await pool.query('SELECT * FROM consultation_prescription_items ORDER BY position')).rows
    expect(rows[0]).toMatchObject({ medicine_id: null, authorized_quantity: null, medicine_name: manual.medicineName })
    expect(rows[1]).toMatchObject({ medicine_id: '9007199254740993', authorized_quantity: 10, medicine_name: 'Zora Fictional' })
    expect((await read()).prescription_items[1]).toMatchObject({ medicineId: medicine.id, authorizedQuantity: 10, medicineName: 'Zora Fictional' })
  })
  it.each(['missing', 'inactive'])('rolls back all changes for a %s product', async kind => {
    await save([manual])
    const before = await read()
    if (kind === 'inactive') await pool.query('UPDATE medicines SET is_active=false WHERE id=$1', [medicine.id])
    await expect(save([linked(medicine.id), linked(kind === 'missing' ? '9223372036854775807' : medicine.id)])).rejects.toMatchObject({ code: 'PRESCRIPTION_MEDICINE_UNAVAILABLE' })
    expect(await read()).toEqual(before)
  })
  it('denies wrong-Doctor saves and Admin clinical access', async () => {
    await expect(repository.saveClinicalDraft({ appointmentId, doctorId: Number(doctorId) + 100, draft: draft([manual]) })).rejects.toMatchObject({ code: 'APPOINTMENT_ACCESS_DENIED' })
    await expect(repository.getClinicalWorkspace({ appointmentId, userId: Number(doctorId), userRole: 'admin' })).rejects.toMatchObject({ code: 'APPOINTMENT_ACCESS_DENIED' })
    expect((await read()).prescription_items).toEqual([])
  })
  it('serializes Finish and Save and retains immutable stable prescription IDs after completion', async () => {
    await save([linked(medicine.id)])
    await Promise.allSettled([save([manual, linked(medicine.id)]), repository.finishConsultation({ appointmentId, doctorId: Number(doctorId), now: new Date() })])
    const before = await read()
    expect(before.finished_at).not.toBeNull()
    await expect(save([])).rejects.toMatchObject({ code: 'CLINICAL_WORKSPACE_LOCKED' })
    await repository.finishConsultation({ appointmentId, doctorId: Number(doctorId), now: new Date() })
    expect((await read()).prescription_items).toEqual(before.prescription_items)
    expect((await repository.getClinicalWorkspace({ appointmentId, userId: Number(patientId), userRole: 'patient' })).prescription_items).toEqual(before.prescription_items)
  })
  it('coordinates deactivation and clinical saves through medicine locks', async () => {
    const results = await Promise.allSettled([save([linked(medicine.id)]), catalog.update(medicine.id, { expectedUpdatedAt: medicine.updatedAt, isActive: false })])
    expect(results[1].status).toBe('fulfilled')
    const rows = (await read()).prescription_items
    if (results[0].status === 'fulfilled') expect(rows[0].medicineId).toBe(medicine.id)
    else { expect(results[0].reason.code).toBe('PRESCRIPTION_MEDICINE_UNAVAILABLE'); expect(rows).toEqual([]) }
  })
  it('refreshes reference protection when an Admin waits behind a committing clinical save', async () => {
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM medicines WHERE id=$1 FOR UPDATE', [medicine.id])
      const admin = catalog.update(medicine.id, { expectedUpdatedAt: medicine.updatedAt, name: 'Changed identity' })
      // The row lock protects the reference insertion until commit; Admin must see it afterwards.
      await blocker.query("INSERT INTO consultation_prescription_items(consultation_id,position,medicine_name,dosage,frequency,duration,medicine_id,authorized_quantity) VALUES ($1,0,'Zora Fictional','demo','daily','3 days',$2,10)", [consultationId, medicine.id])
      await blocker.query('COMMIT')
      await expect(admin).rejects.toMatchObject({ code: 'MEDICINE_IN_USE' })
      expect((await catalog.getCatalogItem(medicine.id)).name).toBe('Zora Fictional')
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
})
