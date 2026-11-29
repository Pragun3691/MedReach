import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { createCheckoutRepository } from '../src/data-access/checkout.repository.js'
import { createCheckoutService } from '../src/services/checkout.service.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'

const testDatabaseUrl = process.env.TEST_DATABASE_URL

describe.skipIf(!testDatabaseUrl)('marketplace eligibility and preview PostgreSQL integration', () => {
  let pool, schema, repository, catalog, doctorId, patientId, appointmentId, consultationId, medicine
  beforeAll(async () => {
    assertSafeTestDatabaseUrl(testDatabaseUrl)
    schema = `checkout_preview_${randomUUID().replaceAll('-', '')}`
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
    repository = createCheckoutService(createCheckoutRepository(() => pool), () => new Date('2030-02-01T00:00:00Z'))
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
    await pool.query('DELETE FROM medicine_prescription_allocations; DELETE FROM medicine_order_items; DELETE FROM medicine_orders; DELETE FROM consultation_prescription_items')
    // The sync privacy test transfers this shared appointment to another Patient.
    // Restore ownership as well as status so subsequent eligibility tests are independent.
    await pool.query("UPDATE appointments SET status='booked',patient_id=$2 WHERE id=$1", [appointmentId, patientId])
    await pool.query("UPDATE consultations SET finished_at=NULL,notes='' WHERE id=$1", [consultationId])
    await pool.query('DELETE FROM medicines')
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'),9007199254740993,false)")
    medicine = await catalog.create({ name: 'Zora Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
  })

  const now = '2030-02-01T00:00:00Z'
  const eligibility = (ids = [medicine.id], appointment) => repository.eligibility(patientId, { medicineIds: ids, appointmentId: appointment })
  const preview = (quantity = 1) => repository.preview(patientId, { items: [{ medicineId: medicine.id, quantity }] })
  async function complete(at = '2030-01-20T00:00:00Z') {
    await pool.query("UPDATE appointments SET status='completed' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET started_at=$2::timestamptz-interval '1 hour', finished_at=$2 WHERE id=$1", [consultationId, at])
  }
  async function rx({ id = medicine.id, quantity = 10, position = 0, consultation = consultationId } = {}) {
    return (await pool.query("INSERT INTO consultation_prescription_items(consultation_id,position,medicine_name,dosage,frequency,duration,medicine_id,authorized_quantity) VALUES ($1,$2,'Synthetic Rx','demo','daily','3 days',$3,$4) RETURNING id", [consultation, position, id, id == null ? null : quantity])).rows[0].id
  }
  async function allocate(rxId, quantity, released = false) {
    const order = (await pool.query("INSERT INTO medicine_orders(patient_id,idempotency_key,checkout_payload_hash,total_amount) VALUES ($1,$2,$3,1.00) RETURNING id", [patientId, randomUUID(), 'a'.repeat(64)])).rows[0].id
    const item = (await pool.query("INSERT INTO medicine_order_items(order_id,medicine_id,quantity,medicine_name_snapshot,manufacturer_snapshot,strength_snapshot,dosage_form_snapshot,selling_unit_snapshot,unit_price_snapshot,line_total,prescription_classification_snapshot) VALUES ($1,$2,$3::integer,'Zora Fictional','Demo Labs','demo','tablet','tablet',1.00,($3::integer)::numeric,'prescription_only') RETURNING id", [order, medicine.id, quantity])).rows[0].id
    return (await pool.query("INSERT INTO medicine_prescription_allocations(order_item_id,prescription_item_id,allocated_quantity,released_at) VALUES ($1,$2,$3,$4) RETURNING id", [item, rxId, quantity, released ? now : null])).rows[0].id
  }
  async function databaseState() {
    const state = {}
    for (const table of ['medicines', 'medicine_orders', 'medicine_order_items', 'medicine_prescription_allocations', 'notifications', 'consultation_prescription_items', 'consultations']) {
      state[table] = (await pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows
    }
    return state
  }
  it('sync candidates require completed owned catalog-linked prescriptions and never expose clinical text',async()=>{
    const linked=await rx();await rx({id:null,position:1})
    expect((await repository.prescriptionSync(patientId,{limit:50})).items).toEqual([])
    await complete()
    const result=await repository.prescriptionSync(patientId,{limit:50})
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({prescriptionItemId:String(linked),consultationId:String(consultationId),appointmentId:String(appointmentId),medicineId:medicine.id,authorizedQuantity:10,remainingQuantity:'10',aggregateRemainingQuantity:'10'})
    expect(Object.keys(result.items[0])).not.toContain('notes');expect(Object.keys(result.items[0])).not.toContain('dosage')
    const foreign=(await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Other Fictional Patient',$1,'synthetic','patient') RETURNING id",[randomUUID()+'@example.test'])).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)',[foreign])
    expect((await repository.prescriptionSync(foreign,{limit:50})).items).toEqual([])
    await pool.query('UPDATE appointments SET patient_id=$1 WHERE id=$2',[foreign,appointmentId])
    expect((await repository.prescriptionSync(patientId,{limit:50})).items).toEqual([])
  })
  it('sync window excludes exactly expired and future completion timestamps',async()=>{
    await rx();await complete()
    expect((await repository.prescriptionSync(patientId,{limit:50})).items).toHaveLength(1)
    await complete('2030-01-02T00:00:00Z')
    expect((await repository.prescriptionSync(patientId,{limit:50})).items).toEqual([])
    await complete('2030-02-02T00:00:00Z')
    expect((await repository.prescriptionSync(patientId,{limit:50})).items).toEqual([])
  })
  it('sync preserves exact large prescription IDs and deterministic pagination without any persisted mutations',async()=>{
    await pool.query("SELECT setval(pg_get_serial_sequence('consultation_prescription_items','id'),9007199254740993,false)")
    const first=await rx();const second=await rx({position:1});await complete()
    const before=await databaseState()
    const page=await repository.prescriptionSync(patientId,{limit:1})
    expect(page.items[0].prescriptionItemId).toBe('9007199254740993');expect(page.nextAfter).toBe(String(first));expect(page.hasMore).toBe(true)
    const last=await repository.prescriptionSync(patientId,{limit:1,after:page.nextAfter})
    expect(last.items[0].prescriptionItemId).toBe(String(second));expect(last.hasMore).toBe(false)
    expect(await databaseState()).toEqual(before)
  })
  it('sync reports stock, inactive status and exhausted scoped entitlement without allocating or consuming anything',async()=>{
    const prescribed=await rx();await complete();await allocate(prescribed,10)
    await pool.query('UPDATE medicines SET stock_quantity=0 WHERE id=$1',[medicine.id])
    const before=await databaseState()
    expect((await repository.prescriptionSync(patientId,{limit:50})).items[0]).toMatchObject({available:true,stockQuantity:0,remainingQuantity:'0',aggregateRemainingQuantity:'0'})
    expect(await databaseState()).toEqual(before)
    await pool.query('UPDATE medicines SET is_active=false WHERE id=$1',[medicine.id])
    expect((await repository.prescriptionSync(patientId,{limit:50})).items[0]).toMatchObject({available:false,stockQuantity:0,remainingQuantity:'0'})
  })
  it('sync uses prescribed OTC units independently of Rx entitlement without stock mutation',async()=>{
    await pool.query("UPDATE medicines SET prescription_classification='otc' WHERE id=$1",[medicine.id])
    await rx({quantity:4});await complete()
    const before=await databaseState()
    expect((await repository.prescriptionSync(patientId,{limit:50})).items[0]).toMatchObject({requiresPrescription:false,authorizedQuantity:4,remainingQuantity:'4',aggregateRemainingQuantity:null})
    expect(await databaseState()).toEqual(before)
  })
  it('requires completed consultations and excludes manual items and exact-ID mismatches', async () => {
    await rx()
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
    await complete()
    expect((await eligibility()).items[0].remainingQuantity).toBe('10')
    await pool.query('DELETE FROM consultation_prescription_items')
    await rx({ id: null })
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
    const other = await catalog.create({ name: 'Other Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
    await rx({ id: other.id, position: 1 })
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
  })
  it('protects patient ownership and applies appointment filters without exposing other prescriptions', async () => {
    await complete()
    const id = await rx()
    expect((await eligibility()).items[0].prescriptions[0].prescriptionItemId).toBe(id)
    expect((await eligibility(undefined, '9223372036854775807')).items[0].prescriptions).toEqual([])
    const other = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Other Patient',$1,'synthetic','patient') RETURNING id", [randomUUID() + '@example.test'])).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)', [other])
    const privateResult = await repository.eligibility(other, { medicineIds: [medicine.id] })
    expect(privateResult.items[0].prescriptions).toEqual([])
    expect(JSON.stringify(privateResult)).not.toContain('Synthetic notes')
  })
  it('expires at the exact 30-day boundary without losing microsecond precision', async () => {
    await rx()
    await complete('2030-01-02T00:00:00.000001Z')
    expect((await eligibility()).items[0].remainingQuantity).toBe('10')
    expect((await eligibility()).items[0].prescriptions[0].expiresAt).toBe('2030-02-01T00:00:00.000001Z')
    await complete('2030-01-02T00:00:00Z')
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
    await complete('2030-01-01T23:59:59.999999Z')
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
  })
  it('subtracts partial active allocations, restores released quantities and handles exhaustion', async () => {
    await complete()
    const id = await rx()
    const allocation = await allocate(id, 4)
    expect((await eligibility()).items[0].remainingQuantity).toBe('6')
    expect((await preview(7)).items[0].issues).toContain('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT')
    expect((await preview(6)).canPlaceOrder).toBe(true)
    await pool.query('UPDATE medicine_prescription_allocations SET released_at=$2 WHERE id=$1', [allocation, now])
    expect((await eligibility()).items[0].remainingQuantity).toBe('10')
    await allocate(id, 10)
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
    expect((await eligibility()).items[0].prescriptions).toEqual([])
  })
  it('orders eligible prescriptions FIFO by completion time then numeric prescription ID', async () => {
    await complete()
    const first = await rx()
    const second = await rx({ position: 1 })
    const slot = (await pool.query("INSERT INTO slots(availability_block_id,start_at,end_at) SELECT availability_block_id,'2030-01-02T09:00Z','2030-01-02T09:30Z' FROM slots WHERE id=(SELECT slot_id FROM appointments WHERE id=$1) RETURNING id", [appointmentId])).rows[0].id
    const appointment = (await pool.query("INSERT INTO appointments(patient_id,slot_id,status) VALUES ($1,$2,'completed') RETURNING id", [patientId, slot])).rows[0].id
    const consultation = (await pool.query("INSERT INTO consultations(appointment_id,started_at,finished_at) VALUES ($1,'2030-01-10T00:00Z','2030-01-10T01:00Z') RETURNING id", [appointment])).rows[0].id
    const oldest = await rx({ consultation })
    expect((await eligibility()).items[0].prescriptions.map(row => row.prescriptionItemId)).toEqual([oldest, first, second])
    expect((await eligibility()).items[0].remainingQuantity).toBe('30')
    // Remove this independent fixture so the next test's reset remains isolated.
    await pool.query('DELETE FROM consultation_prescription_items WHERE consultation_id=$1', [consultation])
    await pool.query('DELETE FROM consultations WHERE id=$1', [consultation])
    await pool.query('DELETE FROM appointments WHERE id=$1', [appointment])
    await pool.query('DELETE FROM slots WHERE id=$1', [slot])
  })
  it('reports inactive and missing products without entitlements; OTC never consumes prescriptions', async () => {
    await complete()
    await rx()
    await catalog.update(medicine.id, { expectedUpdatedAt: medicine.updatedAt, isActive: false })
    expect((await eligibility()).items[0]).toMatchObject({ available: false, remainingQuantity: '0', prescriptions: [] })
    expect((await preview()).items[0].issues).toContain('MEDICINE_UNAVAILABLE')
    expect((await eligibility(['9223372036854775807'])).items[0].available).toBe(false)
    await pool.query("UPDATE medicines SET is_active=true,prescription_classification='otc' WHERE id=$1", [medicine.id])
    expect((await eligibility()).items[0]).toMatchObject({ requiresPrescription: false, remainingQuantity: null, prescriptions: [] })
    expect((await preview()).canPlaceOrder).toBe(true)
  })
  it('uses exact persisted prices, reports stock issues and makes no mutations even across repeated previews', async () => {
    await complete()
    await rx()
    await pool.query("UPDATE medicines SET price=19.99 WHERE id=$1", [medicine.id])
    const before = await databaseState()
    expect(await preview(3)).toMatchObject({ total: '59.97', canPlaceOrder: true })
    expect((await preview(11)).items[0].issues).toContain('INSUFFICIENT_STOCK')
    await preview(3)
    await eligibility()
    expect(await databaseState()).toEqual(before)
  })
  it('reports persisted monetary overflow and mixed cart failures without mutations or clinical fields', async () => {
    await complete()
    await rx()
    await pool.query('UPDATE medicines SET price=99999999.99 WHERE id=$1', [medicine.id])
    const before = await databaseState()
    const result = await repository.preview(patientId, { items: [{ medicineId: medicine.id, quantity: 2 }, { medicineId: '9223372036854775807', quantity: 1 }] })
    expect(result).toMatchObject({ canPlaceOrder: false, total: null })
    expect(result.items.map(row => row.issues)).toEqual([['MONETARY_OVERFLOW'], ['MEDICINE_UNAVAILABLE']])
    expect(Object.keys(result.items[0]).sort()).toEqual(['medicineId','quantity','unitPrice','lineTotal','issues'].sort())
    expect(JSON.stringify(result)).not.toContain('prescriptionItemId')
    expect(await databaseState()).toEqual(before)
  })
})
