import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { createCheckoutRepository } from '../src/data-access/checkout.repository.js'
import { createMedicineOrderRepository } from '../src/data-access/medicine-order.repository.js'
import { createOrderManagementRepository } from '../src/data-access/order-management.repository.js'
import { createOrderManagementService } from '../src/services/order-management.service.js'
import { createMedicineOrderService } from '../src/services/medicine-order.service.js'
import { createCheckoutService } from '../src/services/checkout.service.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'

const testDatabaseUrl = process.env.TEST_DATABASE_URL

describe.skipIf(!testDatabaseUrl)('order management cancellation and notifications PostgreSQL integration', () => {
  let management, adminId
  let orders
  let pool, schema, repository, catalog, doctorId, patientId, appointmentId, consultationId, medicine
  beforeAll(async () => {
    assertSafeTestDatabaseUrl(testDatabaseUrl)
    schema = `order_management_${randomUUID().replaceAll('-', '')}`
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
    management = createOrderManagementService(createOrderManagementRepository(() => pool))
    adminId = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Demo Admin','management-admin@example.test','synthetic','admin') RETURNING id")).rows[0].id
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
    await pool.query('DELETE FROM notifications; DELETE FROM medicine_prescription_allocations; DELETE FROM medicine_order_items; DELETE FROM medicine_orders; DELETE FROM consultation_prescription_items')
    await pool.query("UPDATE appointments SET status='booked' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET finished_at=NULL,notes='' WHERE id=$1", [consultationId])
    await pool.query('DELETE FROM medicines')
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'),9007199254740993,false)")
    await pool.query("SELECT setval(pg_get_serial_sequence('medicine_orders','id'),9007199254740993,false)")
    medicine = await catalog.create({ name: 'Zora Fictional', manufacturer: 'Demo Labs', strength: 'demo', dosageForm: 'tablet', category: 'other', prescriptionClassification: 'prescription_only', sellingUnit: 'tablet', price: '1.00', stockQuantity: 10, isActive: true })
  })

  const eligibility = (ids = [medicine.id], appointment) => repository.eligibility(patientId, { medicineIds: ids, appointmentId: appointment })
  async function complete(at = new Date(Date.now() - 3600000).toISOString()) {
    await pool.query("UPDATE appointments SET status='completed' WHERE id=$1", [appointmentId])
    await pool.query("UPDATE consultations SET started_at=$2::timestamptz-interval '1 hour', finished_at=$2 WHERE id=$1", [consultationId, at])
  }
  async function rx({ id = medicine.id, quantity = 10, position = 0, consultation = consultationId } = {}) {
    return (await pool.query("INSERT INTO consultation_prescription_items(consultation_id,position,medicine_name,dosage,frequency,duration,medicine_id,authorized_quantity) VALUES ($1,$2,'Synthetic Rx','demo','daily','3 days',$3,$4) RETURNING id", [consultation, position, id, id == null ? null : quantity])).rows[0].id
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
  async function otherPatient() {
    const id = (await pool.query("INSERT INTO users(full_name,email,password_hash,role) VALUES ('Other Demo Patient',$1,'synthetic','patient') RETURNING id", [randomUUID()+'@example.test'])).rows[0].id
    await pool.query('INSERT INTO patient_profiles(user_id) VALUES ($1)', [id])
    return id
  }

  const patient = () => ({id: patientId, role:'patient'})
  const admin = () => ({id: adminId, role:'admin'})
  const cancel = id => management.cancel(patient(),id)
  async function prepare() { await complete(); await rx(); return (await place()).order }
  async function notifications() { return (await pool.query('SELECT recipient_user_id,type,message,action_path FROM notifications ORDER BY id')).rows }
  async function advance(id,status) {
    for (const next of ['confirmed','processing','shipped','delivered']) {
      await management.transition(admin(),id,next)
      if (next===status) return
    }
  }
  it('lists only owned orders with status filters, stable pagination and historical snapshots', async () => {
    const first = await prepare()
    const second = (await place()).order
    await pool.query("UPDATE medicine_orders SET created_at='2026-01-01T00:00Z'")
    await management.transition(admin(),second.id,'confirmed')
    await catalog.update(medicine.id,{expectedUpdatedAt:(await catalog.getCatalogItem(medicine.id)).updatedAt,price:'9.99',nameHi:'नया'})
    const list = await management.list(patient(),{limit:1,offset:0})
    expect(list.total).toBe(2)
    expect(list.items[0].id).toBe(second.id)
    expect((await management.list(patient(),{limit:1,offset:1})).items[0].id).toBe(first.id)
    expect((await management.list(patient(),{limit:20,offset:0,status:'placed'})).items.map(row=>row.id)).toEqual([first.id])
    expect((await management.get(patient(),first.id)).items[0]).toMatchObject({unitPrice:'1.00',lineTotal:'2.00',medicineNameHi:null})
    const other = {id:await otherPatient(),role:'patient'}
    expect((await management.list(other,{limit:20,offset:0})).total).toBe(0)
    for (const id of [first.id,'9223372036854775807']) {
      await expect(management.get(other,id)).rejects.toMatchObject({status:404,code:'MEDICINE_ORDER_NOT_FOUND'})
      await expect(management.cancel(other,id)).rejects.toMatchObject({status:404,code:'MEDICINE_ORDER_NOT_FOUND'})
    }
    const admins = await management.list(admin(),{limit:20,offset:0,status:'confirmed'})
    expect(admins.items.map(row=>row.id)).toEqual([second.id])
    const detail = await management.get(admin(),first.id)
    expect(detail.buyer).toEqual({id:patientId,fullName:'Demo Patient'})
    expect(detail.totalAmount).toBe('2.00')
    expect(detail.payment).toBeNull()
    expect(detail.id).toBe('9007199254740993')
    expect(Object.keys(detail).sort()).toEqual(['payment','id','status','totalAmount','createdAt','items','simulated','canCancel','confirmedAt','processingAt','shippedAt','deliveredAt','cancelledAt','cancellationReason','buyer'].sort())
    expect(JSON.stringify(detail)).not.toContain('checkout_payload_hash')
    expect(JSON.stringify(detail)).not.toContain('prescriptionItemId')
    expect(JSON.stringify(detail)).not.toContain('allocatedQuantity')
    expect(JSON.stringify(detail)).not.toContain('clinical')
    expect((await management.get(patient(),first.id)).buyer).toBeUndefined()
  })
  it('enforces every forward transition, timestamps and exactly the required notifications', async () => {
    const order = await prepare()
    for (const status of ['confirmed','processing','shipped','delivered']) {
      const result = await management.transition(admin(),order.id,status)
      expect(result.status).toBe(status)
      expect(result[status+'At']).toBeInstanceOf(Date)
      await expect(management.transition(admin(),order.id,status)).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
    }
    expect((await management.get(patient(),order.id)).canCancel).toBe(false)
    const rows = await notifications()
    expect(rows.map(row=>row.type)).toEqual(['medicine_order_confirmed','medicine_order_shipped','medicine_order_delivered'])
    for(const row of rows) {
      expect(row.recipient_user_id).toBe(patientId)
      expect(row.action_path).toBe('/orders/'+order.id)
      expect(row.message).not.toContain('Synthetic')
    }
    expect(await stock()).toBe(8)
  })
  it('restores OTC inventory with exact historical money and no allocation records', async () => {
    const m=await otc()
    const order=(await place(checkout([{medicineId:m.id,quantity:3,expectedUnitPrice:'0.10'}],'0.30'))).order
    expect(await stock(m.id)).toBe(7)
    const result=await cancel(order.id)
    expect(result.totalAmount).toBe('0.30')
    expect(result.items[0]).toMatchObject({unitPrice:'0.10',lineTotal:'0.30',medicineNameHi:'बेला'})
    expect(await stock(m.id)).toBe(10)
    expect((await pool.query('SELECT * FROM medicine_prescription_allocations')).rows).toEqual([])
  })
  it('rejects skipped, reversed and cancelled transitions without any state or notification change', async () => {
    const order = await prepare()
    for(const status of ['placed','processing','shipped','delivered','cancelled']) {
      const before=await databaseState()
      await expect(management.transition(admin(),order.id,status)).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
      expect(await databaseState()).toEqual(before)
    }
    await advance(order.id,'processing')
    await expect(management.transition(admin(),order.id,'confirmed')).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
    await management.cancel(admin(),order.id,'Demo cancellation')
    await expect(management.transition(admin(),order.id,'shipped')).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
  })
  it.each(['placed','confirmed','processing','shipped','delivered'])('permits Patient cancellation only when placed: %s', async status => {
    const order=await prepare()
    if(status!=='placed') await advance(order.id,status)
    const before=await databaseState()
    if(status==='placed') {
      const result=await cancel(order.id)
      expect(result).toMatchObject({status:'cancelled',canCancel:false,cancellationReason:null})
      expect(await stock()).toBe(10)
    } else {
      await expect(cancel(order.id)).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
      expect(await databaseState()).toEqual(before)
    }
  })
  it.each(['placed','confirmed','processing','shipped','delivered'])('enforces Admin cancellation limits and reason: %s', async status => {
    const order=await prepare()
    if(status!=='placed') await advance(order.id,status)
    if(['placed','confirmed','processing'].includes(status)) {
      await expect(management.cancel(admin(),order.id)).rejects.toMatchObject({code:'VALIDATION_ERROR'})
      const result=await management.cancel(admin(),order.id,'Synthetic reason')
      expect(result).toMatchObject({status:'cancelled',cancellationReason:'Synthetic reason'})
      const stored=(await pool.query('SELECT cancelled_by_user_id,cancelled_at FROM medicine_orders WHERE id=$1',[order.id])).rows[0]
      expect(stored.cancelled_by_user_id).toBe(adminId)
      expect(stored.cancelled_at).toBeInstanceOf(Date)
      expect(await stock()).toBe(10)
    } else await expect(management.cancel(admin(),order.id,'Demo')).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
  })
  it('restores inactive inventory and unreleased entitlement once while preserving allocation history and advancing tokens', async () => {
    const order=await prepare()
    await pool.query("UPDATE medicines SET is_active=false,updated_at='2099-01-01T00:00:00.123456Z' WHERE id=$1",[medicine.id])
    const beforeAlloc=(await pool.query('SELECT * FROM medicine_prescription_allocations')).rows
    await cancel(order.id)
    expect(await stock()).toBe(10)
    const after=(await pool.query('SELECT * FROM medicine_prescription_allocations')).rows
    expect(after.map(row=>row.id)).toEqual(beforeAlloc.map(row=>row.id))
    expect(after[0].released_at).toBeInstanceOf(Date)
    expect((await pool.query("SELECT updated_at > '2099-01-01T00:00:00.123456Z' AS advanced FROM medicines WHERE id=$1",[medicine.id])).rows[0].advanced).toBe(true)
    const before=await databaseState()
    await expect(cancel(order.id)).rejects.toMatchObject({code:'MEDICINE_ORDER_STATE_CONFLICT'})
    expect(await databaseState()).toEqual(before)
    expect((await notifications()).map(row=>row.type)).toEqual(['medicine_order_cancelled'])
    await pool.query('UPDATE medicines SET is_active=true WHERE id=$1',[medicine.id])
    expect((await eligibility()).items[0].remainingQuantity).toBe('10')
  })
  it('keeps released expired prescriptions ineligible', async () => {
    const order=await prepare()
    await pool.query("UPDATE consultations SET started_at=now()-interval '901 hours',finished_at=now()-interval '900 hours' WHERE id=$1",[consultationId])
    await cancel(order.id)
    expect((await eligibility()).items[0].remainingQuantity).toBe('0')
    expect((await pool.query('SELECT released_at FROM medicine_prescription_allocations')).rows[0].released_at).not.toBeNull()
  })
  it('preserves previously released allocation timestamps instead of rewriting history', async () => {
    const order=await prepare()
    await pool.query("UPDATE medicine_prescription_allocations SET released_at='2020-01-01T00:00Z'")
    const before=(await pool.query('SELECT id,released_at FROM medicine_prescription_allocations')).rows
    await cancel(order.id)
    expect((await pool.query('SELECT id,released_at FROM medicine_prescription_allocations')).rows).toEqual(before)
    expect(await stock()).toBe(10)
  })
  it('rolls back inventory overflow without releasing entitlement or writing notifications', async () => {
    const order=await prepare()
    await pool.query('UPDATE medicines SET stock_quantity=2147483647 WHERE id=$1',[medicine.id])
    const before=await databaseState()
    await expect(cancel(order.id)).rejects.toMatchObject({code:'INVENTORY_OVERFLOW'})
    expect(await databaseState()).toEqual(before)
  })
  it('serializes duplicate cancellations and sends exactly one owning-Patient notification', async () => {
    const order=await prepare()
    const results=await Promise.allSettled([cancel(order.id),cancel(order.id)])
    expect(results.filter(row=>row.status==='fulfilled')).toHaveLength(1)
    expect(results.find(row=>row.status==='rejected').reason.code).toBe('MEDICINE_ORDER_STATE_CONFLICT')
    expect(await stock()).toBe(10)
    expect(await notifications()).toMatchObject([{recipient_user_id:patientId,type:'medicine_order_cancelled',action_path:'/orders/'+order.id}])
    expect((await pool.query('SELECT count(*)::int AS count FROM medicine_prescription_allocations WHERE released_at IS NOT NULL')).rows[0].count).toBe(1)
  })
  it('serializes cancellation and checkout without losing stock or entitlement', async () => {
    await complete(); await rx({quantity:2})
    const order=(await place()).order
    const results=await Promise.allSettled([cancel(order.id),place()])
    expect(results[0].status).toBe('fulfilled')
    if(results[1].status==='rejected') expect(results[1].reason.code).toBe('PRESCRIPTION_ELIGIBILITY_INSUFFICIENT')
    expect(await stock()).toBe(results[1].status==='fulfilled'?8:10)
    const active=(await pool.query('SELECT coalesce(sum(allocated_quantity),0)::text AS qty FROM medicine_prescription_allocations WHERE released_at IS NULL')).rows[0].qty
    expect(active).toBe(results[1].status==='fulfilled'?'2':'0')
  })
  it('coordinates cancellation and optimistic Admin inventory updates', async () => {
    const order=await prepare()
    medicine=await catalog.getCatalogItem(medicine.id)
    const results=await Promise.allSettled([cancel(order.id),catalog.update(medicine.id,{expectedUpdatedAt:medicine.updatedAt,stockQuantity:50})])
    expect(results[0].status).toBe('fulfilled')
    if(results[1].status==='rejected') expect(results[1].reason.code).toBe('MEDICINE_UPDATE_CONFLICT')
    expect(await stock()).toBe(results[1].status==='fulfilled'?52:10)
  })
  it('serializes Patient cancellation against Admin confirmation with no duplicate events', async () => {
    const order=await prepare()
    const results=await Promise.allSettled([cancel(order.id),management.transition(admin(),order.id,'confirmed')])
    expect(results.filter(row=>row.status==='fulfilled')).toHaveLength(1)
    expect(results.find(row=>row.status==='rejected').reason.code).toBe('MEDICINE_ORDER_STATE_CONFLICT')
    const final=await management.get(patient(),order.id)
    expect(await stock()).toBe(final.status==='cancelled'?10:8)
    expect((await notifications()).length).toBe(1)
  })
  it.each(['cancel','transition'])('rolls back %s including notifications after a forced post-write failure', async operation => {
    const order=await prepare()
    const provider=()=>({async connect(){
      const client=await pool.connect()
      return {release:()=>client.release(),async query(sql,values){
        const result=await client.query(sql,values)
        if(sql.startsWith('INSERT INTO notifications')) throw new Error('Synthetic post-notification failure')
        return result
      }}
    }})
    const failing=createOrderManagementService(createOrderManagementRepository(provider))
    const before=await databaseState()
    const request=operation==='cancel'?failing.cancel(patient(),order.id):failing.transition(admin(),order.id,'confirmed')
    await expect(request).rejects.toThrow('Synthetic post-notification failure')
    expect(await databaseState()).toEqual(before)
    await cancel(order.id)
    expect((await notifications()).length).toBe(1)
  })
  it('concurrent duplicate confirmations emit only one event', async()=>{
    const order=await prepare()
    const results=await Promise.allSettled([management.transition(admin(),order.id,'confirmed'),management.transition(admin(),order.id,'confirmed')])
    expect(results.filter(row=>row.status==='fulfilled')).toHaveLength(1)
    expect((await notifications()).map(row=>row.type)).toEqual(['medicine_order_confirmed'])
  })
})
