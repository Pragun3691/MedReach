import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { createCheckoutRepository } from '../src/data-access/checkout.repository.js'
import { createMedicineOrderRepository } from '../src/data-access/medicine-order.repository.js'
import { createMedicineOrderService } from '../src/services/medicine-order.service.js'
import { createCheckoutService } from '../src/services/checkout.service.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'

const testDatabaseUrl = process.env.TEST_DATABASE_URL

describe.skipIf(!testDatabaseUrl)('transactional medicine orders PostgreSQL integration', () => {
  let orders
  let pool, schema, repository, catalog, doctorId, patientId, appointmentId, consultationId, medicine
  beforeAll(async () => {
    assertSafeTestDatabaseUrl(testDatabaseUrl)
    schema = `medicine_orders_${randomUUID().replaceAll('-', '')}`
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
    orders = createMedicineOrderService(createMedicineOrderRepository(() => pool), { allowSimulatedOrders: true })
    repository = createCheckoutService(createCheckoutRepository(() => pool))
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
    await pool.query("UPDATE appointments SET status='booked' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET finished_at=NULL,notes='' WHERE id=$1", [consultationId])
    await pool.query('DELETE FROM medicines')
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'),9007199254740993,false)")
    medicine = await catalog.create({ name: 'Zora Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
  })

  const now = '2030-02-01T00:00:00Z'
  const eligibility = (ids = [medicine.id], appointment) => repository.eligibility(patientId, { medicineIds: ids, appointmentId: appointment })
  async function complete(at = new Date(Date.now() - 3600000).toISOString()) {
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

  function checkout(items = [{ medicineId: medicine.id, quantity: 2, expectedUnitPrice: '1.00' }], total = '2.00', key = randomUUID()) {
    return { idempotencyKey: key, expectedTotalAmount: total, items }
  }
  const place = payload => orders.place(patientId, payload ?? checkout())
  async function otc() {
    return catalog.create({ name: 'Bela Fictional', nameHi: 'बेला', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'otc', sellingUnit: 'tablet', price: '0.10', stockQuantity: 10, isActive: true })
  }
  async function stock(id = medicine.id) { return (await pool.query('SELECT stock_quantity FROM medicines WHERE id=$1', [id])).rows[0].stock_quantity }
  it('recovers only the owning committed order without additional stock/allocation writes, and never treats absence as cancelled', async()=>{
    await rx();await complete()
    const payload=checkout()
    expect(await orders.reconcile(patientId,{idempotencyKey:payload.idempotencyKey})).toEqual({resolved:false})
    const placed=await place(payload)
    const state=await databaseState()
    const recovered=await orders.reconcile(patientId,{idempotencyKey:payload.idempotencyKey})
    expect(recovered.resolved).toBe(true);expect(recovered.order).toEqual(placed.order)
    expect(await databaseState()).toEqual(state)
    expect(await orders.reconcile(await otherPatient(),{idempotencyKey:payload.idempotencyKey})).toEqual({resolved:false})
    expect((await orders.reconcile(patientId,{idempotencyKey:payload.idempotencyKey})).order.id).toBe(placed.order.id)
    expect(await stock()).toBe(8)
  })
  async function otherPatient() {
    const id = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Other Demo Patient',$1,'synthetic','patient') RETURNING id", [randomUUID()+'@example.test'])).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)', [id])
    return id
  }
  it('places OTC orders with exact deductions, money, snapshots, string IDs and no prescription allocation', async () => {
    const m = await otc()
    const result = await place(checkout([{ medicineId: m.id, quantity: 3, expectedUnitPrice: '0.10' }], '0.30'))
    expect(result).toMatchObject({ idempotentReplay: false, order: { status: 'placed', totalAmount: '0.30', items: [{ medicineId: m.id, quantity: 3, medicineName: 'Bela Fictional', medicineNameHi: 'बेला', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', sellingUnit: 'tablet', prescriptionClassification: 'otc', unitPrice: '0.10', lineTotal: '0.30' }] } })
    expect(typeof result.order.id).toBe('string')
    expect(await stock(m.id)).toBe(7)
    expect((await pool.query('SELECT * FROM medicine_prescription_allocations')).rows).toEqual([])
    expect((await pool.query('SELECT * FROM medicine_order_items WHERE order_id=$1', [result.order.id])).rows[0]).toMatchObject({ medicine_id: m.id, unit_price_snapshot: '0.10', line_total: '0.30', medicine_name_hi_snapshot: 'बेला' })
    expect((await pool.query('SELECT * FROM notifications')).rows).toEqual([])
    expect(result.order).not.toHaveProperty('patientId')
    expect(JSON.stringify(result)).not.toContain('prescriptionItemId')
  })
  it('places mixed Rx/OTC orders with partial FIFO allocations and no OTC entitlement consumption', async () => {
    await complete()
    const first = await rx({ quantity: 2 })
    const second = await rx({ quantity: 5, position: 1 })
    const m = await otc()
    const result = await place(checkout([{ medicineId: m.id, quantity: 3, expectedUnitPrice: '0.10' }, { medicineId: medicine.id, quantity: 4, expectedUnitPrice: '1.00' }], '4.30'))
    const allocations = (await pool.query('SELECT prescription_item_id,allocated_quantity FROM medicine_prescription_allocations ORDER BY id')).rows
    expect(allocations).toEqual([{ prescription_item_id: first, allocated_quantity: 2 }, { prescription_item_id: second, allocated_quantity: 2 }])
    expect(result.order.totalAmount).toBe('4.30')
    expect(await stock()).toBe(6)
    expect(await stock(m.id)).toBe(7)
    expect((await eligibility()).items[0].remainingQuantity).toBe('3')
  })
  it.each(['expired', 'exhausted', 'manual', 'foreign', 'draft'])('rejects %s prescriptions and rolls back all state', async kind => {
    await complete(kind === 'expired' ? new Date(Date.now()-720*3600000-10000).toISOString() : undefined)
    const id = await rx({ id: kind === 'manual' ? null : medicine.id })
    if (kind === 'exhausted') await allocate(id, 10)
    if (kind === 'foreign') await pool.query('UPDATE appointments SET patient_id=$2 WHERE id=$1', [appointmentId, await otherPatient()])
    if (kind === 'draft') await pool.query('UPDATE consultations SET finished_at=NULL WHERE id=$1', [consultationId])
    const before = await databaseState()
    await expect(place()).rejects.toMatchObject({ code: 'PRESCRIPTION_ELIGIBILITY_INSUFFICIENT' })
    expect(await databaseState()).toEqual(before)
    // Restore ownership for the shared fixture.
    await pool.query('UPDATE appointments SET patient_id=$2 WHERE id=$1', [appointmentId, patientId])
  })
  it('honors released allocations while still consuming only remaining authorization', async () => {
    await complete()
    const id = await rx({ quantity: 4 })
    await allocate(id, 4, true)
    await place()
    expect((await pool.query('SELECT SUM(allocated_quantity)::text AS total FROM medicine_prescription_allocations WHERE released_at IS NULL')).rows[0].total).toBe('2')
  })
  it('allocates oldest completion first even when its prescription ID is numerically later', async () => {
    await complete()
    const newer = await rx({ quantity: 5 })
    const slot = (await pool.query("INSERT INTO slots(availability_block_id,start_at,end_at) SELECT availability_block_id,'2030-01-02T09:00Z','2030-01-02T09:30Z' FROM slots WHERE id=(SELECT slot_id FROM appointments WHERE id=$1) RETURNING id", [appointmentId])).rows[0].id
    const appointment = (await pool.query("INSERT INTO appointments(patient_id,slot_id,status) VALUES ($1,$2,'completed') RETURNING id", [patientId, slot])).rows[0].id
    const consultation = (await pool.query("INSERT INTO consultations(appointment_id,started_at,finished_at) VALUES ($1,now()-interval '49 hours',now()-interval '48 hours') RETURNING id", [appointment])).rows[0].id
    const oldest = await rx({ consultation, quantity: 1 })
    await place()
    expect((await pool.query('SELECT prescription_item_id,allocated_quantity FROM medicine_prescription_allocations ORDER BY id')).rows)
      .toEqual([{ prescription_item_id: oldest, allocated_quantity: 1 }, { prescription_item_id: newer, allocated_quantity: 1 }])
  })
  it('scopes identical idempotency keys independently to each patient', async () => {
    const m = await otc()
    const payload = checkout([{ medicineId: m.id, quantity: 1, expectedUnitPrice: '0.10' }], '0.10')
    const first = await place(payload)
    const second = await orders.place(await otherPatient(), payload)
    expect(first.order.id).not.toBe(second.order.id)
    expect(second.idempotentReplay).toBe(false)
    expect(await stock(m.id)).toBe(8)
  })
  it.each(['stock', 'inactive', 'price', 'total', 'overflow', 'missing'])('rejects changed/invalid confirmation %s without mutations', async kind => {
    await complete()
    await rx()
    let payload = checkout()
    if (kind === 'stock') payload = checkout([{ medicineId: medicine.id, quantity: 11, expectedUnitPrice: '1.00' }], '11.00')
    if (kind === 'inactive') await pool.query('UPDATE medicines SET is_active=false WHERE id=$1', [medicine.id])
    if (kind === 'price') await pool.query('UPDATE medicines SET price=2.00 WHERE id=$1', [medicine.id])
    if (kind === 'total') payload.expectedTotalAmount = '3.00'
    if (kind === 'overflow') { await pool.query('UPDATE medicines SET price=99999999.99 WHERE id=$1', [medicine.id]); payload.items[0].expectedUnitPrice = '99999999.99' }
    if (kind === 'missing') payload.items[0].medicineId = '9223372036854775807'
    const before = await databaseState()
    const codes = { stock: 'INSUFFICIENT_STOCK', inactive: 'MEDICINE_UNAVAILABLE', price: 'CHECKOUT_PRICE_CHANGED', total: 'CHECKOUT_PRICE_CHANGED', overflow: 'MONETARY_OVERFLOW', missing: 'MEDICINE_UNAVAILABLE' }
    await expect(place(payload)).rejects.toMatchObject({ code: codes[kind] })
    expect(await databaseState()).toEqual(before)
  })
  it('replays the original snapshot before checking changed price, stock, activity or expiry', async () => {
    await complete()
    await rx()
    const payload = checkout()
    const first = await place(payload)
    await pool.query("UPDATE medicines SET price=9.00,stock_quantity=0,is_active=false WHERE id=$1", [medicine.id])
    await pool.query("UPDATE consultations SET started_at=now()-interval '900 hours',finished_at=now()-interval '800 hours' WHERE id=$1", [consultationId])
    const before = await databaseState()
    expect(await place(payload)).toEqual({ order: first.order, idempotentReplay: true })
    expect(await databaseState()).toEqual(before)
    await expect(place({ ...payload, items: [{ ...payload.items[0], quantity: 1 }], expectedTotalAmount: '1.00' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_CONFLICT' })
    expect(await databaseState()).toEqual(before)
  })
  it('handles concurrent duplicates with one order, one deduction and one allocation', async () => {
    await complete()
    await rx()
    const payload = checkout()
    const results = await Promise.all([place(payload), place(payload)])
    expect(results.map(result => result.idempotentReplay).sort()).toEqual([false, true])
    expect(results[0].order.id).toBe(results[1].order.id)
    expect(await stock()).toBe(8)
    expect((await pool.query('SELECT * FROM medicine_orders')).rowCount).toBe(1)
    expect((await pool.query('SELECT SUM(allocated_quantity)::text AS total FROM medicine_prescription_allocations')).rows[0].total).toBe('2')
  })
  it('serializes different patients competing for insufficient shared OTC stock', async () => {
    const m = await otc()
    const other = await otherPatient()
    const payload = checkout([{ medicineId: m.id, quantity: 7, expectedUnitPrice: '0.10' }], '0.70')
    const results = await Promise.allSettled([place(payload), orders.place(other, payload)])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected').reason.code).toBe('INSUFFICIENT_STOCK')
    expect(await stock(m.id)).toBe(3)
  })
  it('prevents concurrent prescription over-allocation across different checkout keys', async () => {
    await complete()
    await rx({ quantity: 3 })
    const results = await Promise.allSettled([place(), place()])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(result => result.status === 'rejected').reason.code).toBe('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT')
    expect((await pool.query('SELECT SUM(allocated_quantity)::text AS total FROM medicine_prescription_allocations')).rows[0].total).toBe('2')
    expect(await stock()).toBe(8)
  })
  it('coordinates Admin inventory edits and advances the microsecond token monotonically', async () => {
    await complete()
    await rx()
    await pool.query("UPDATE medicines SET updated_at='2099-01-01T00:00:00.123456Z' WHERE id=$1", [medicine.id])
    medicine = await catalog.getCatalogItem(medicine.id)
    const results = await Promise.allSettled([place(), catalog.update(medicine.id, { expectedUpdatedAt: medicine.updatedAt, stockQuantity: 50 })])
    expect(results[0].status).toBe('fulfilled')
    if (results[1].status === 'rejected') expect(results[1].reason.code).toBe('MEDICINE_UPDATE_CONFLICT')
    expect(await stock()).toBe(results[1].status === 'fulfilled' ? 48 : 8)
    expect((await catalog.getCatalogItem(medicine.id)).updatedAt > medicine.updatedAt).toBe(true)
  })
  it('rolls back a forced failure after order, items, allocations and first stock deduction', async () => {
    await complete()
    await rx()
    const m = await otc()
    const provider = () => ({
      async connect() {
        const client = await pool.connect()
        let deductions = 0
        return { release: () => client.release(), async query(sql, values) {
          if (sql.startsWith('UPDATE medicines SET stock_quantity=stock_quantity-') && ++deductions === 2) throw new Error('Synthetic failure after writes')
          return client.query(sql, values)
        } }
      },
    })
    const failing = createMedicineOrderService(createMedicineOrderRepository(provider), { allowSimulatedOrders: true })
    const before = await databaseState()
    await expect(failing.place(patientId, checkout([{ medicineId: medicine.id, quantity: 2, expectedUnitPrice: '1.00' }, { medicineId: m.id, quantity: 1, expectedUnitPrice: '0.10' }], '2.10'))).rejects.toThrow('Synthetic failure after writes')
    expect(await databaseState()).toEqual(before)
    // A subsequent successful request also demonstrates connection/lock release.
    expect((await place()).idempotentReplay).toBe(false)
  })
})
