import { randomUUID } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createDatabaseConfig } from '../src/config/database.js'
import { createMedicineRepository } from '../src/data-access/medicine.repository.js'
import { createMedicineService } from '../src/services/medicine.service.js'
import { createMedicineSchema } from '../src/validation/marketplace.schemas.js'

const databaseUrl = process.env.DATABASE_URL
const product = (overrides = {}) => createMedicineSchema.parse({
  name: 'Zora Demo', nameHi: 'ज़ोरा डेमो', manufacturer: 'Fictional Labs', strength: '5 demo units',
  dosageForm: 'tablet', sellingUnit: 'tablet', category: 'other', prescriptionClassification: 'otc',
  price: '19.99', stockQuantity: 5, isActive: true, ...overrides,
})
const filters = { limit: 50, offset: 0 }

describe.skipIf(!databaseUrl)('medicine catalog PostgreSQL integration', () => {
  let pool
  let schema
  let service
  let patientId
  let consultationId
  beforeAll(async () => {
    // Reject overrides before creating any pool; never use a default/fallback database.
    const url = new URL(databaseUrl)
    if (url.hostname !== '127.0.0.1' || (url.port || '5432') !== '5432'
      || decodeURIComponent(url.pathname) !== '/medreach_test' || url.search !== '') {
      throw new Error('Catalog integration tests require only 127.0.0.1:5432/medreach_test without URL overrides')
    }
    const config = createDatabaseConfig(process.env)
    schema = `medicine_catalog_${randomUUID().replaceAll('-', '')}`
    pool = new pg.Pool({ ...config, options: `-c search_path=${schema}`, max: 4, statement_timeout: 10000 })
    await pool.query(`CREATE SCHEMA "${schema}"`)
    const directory = new URL('../migrations/', import.meta.url)
    for (const name of (await readdir(directory)).filter(name => /^\d+_.+\.js$/.test(name)).sort()) {
      const { up } = await import(new URL(name, directory).href)
      const pgm = new MigrationBuilder({ query() { throw new Error('Unexpected query') } }, undefined, false, console)
      up(pgm)
      await pool.query(pgm.getSql())
    }
    service = createMedicineService(createMedicineRepository(() => pool))
    const doctor = (await pool.query("INSERT INTO users (full_name,email,password_hash,role) VALUES ('Demo Doctor','catalog-doctor@example.test','synthetic','doctor') RETURNING id")).rows[0].id
    await pool.query("INSERT INTO doctor_profiles (user_id,qualification) VALUES ($1,'Demo Qualification')", [doctor])
    patientId = (await pool.query("INSERT INTO users (full_name,email,password_hash,role) VALUES ('Demo Patient','catalog-patient@example.test','synthetic','patient') RETURNING id")).rows[0].id
    await pool.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientId])
    const block = (await pool.query("INSERT INTO availability_blocks (doctor_id,start_at,end_at) VALUES ($1,'2026-10-01T09:00:00Z','2026-10-01T10:00:00Z') RETURNING id", [doctor])).rows[0].id
    const slot = (await pool.query("INSERT INTO slots (availability_block_id,start_at,end_at) VALUES ($1,'2026-10-01T09:00:00Z','2026-10-01T09:30:00Z') RETURNING id", [block])).rows[0].id
    const appointment = (await pool.query("INSERT INTO appointments (patient_id,slot_id,status) VALUES ($1,$2,'completed') RETURNING id", [patientId, slot])).rows[0].id
    consultationId = (await pool.query("INSERT INTO consultations (appointment_id,started_at,finished_at,notes) VALUES ($1,now()-interval '1 hour',now(),'PRIVATE CLINICAL SENTINEL') RETURNING id", [appointment])).rows[0].id
  }, 30000)

  afterAll(async () => {
    if (!pool) return
    try { await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`) } finally { await pool.end() }
  })

  beforeEach(async () => {
    await pool.query('DELETE FROM medicine_prescription_allocations; DELETE FROM medicine_order_items; DELETE FROM medicine_orders; DELETE FROM consultation_prescription_items; DELETE FROM medicines')
  })

  async function persisted(id) {
    return (await pool.query('SELECT *, updated_at::text AS exact_timestamp FROM medicines WHERE id=$1', [id])).rows[0]
  }
  async function update(row, changes) { return service.update(row.id, { expectedUpdatedAt: row.updatedAt, ...changes }) }

  it('creates products with exact persisted money and bigint IDs above MAX_SAFE_INTEGER', async () => {
    await pool.query("SELECT setval(pg_get_serial_sequence('medicines','id'), 9007199254740992, false)")
    const row = await service.create(product())
    expect(row.id).toBe('9007199254740992')
    expect(row.price).toBe('19.99')
    expect(await persisted(row.id)).toMatchObject({ id: row.id, price: '19.99', stock_quantity: 5, name_hi: 'ज़ोरा डेमो' })
    expect((await service.getCatalogItem(row.id)).id).toBe(row.id)
  })

  it('searches English, Hindi and manufacturer and combines category/classification/stock filters', async () => {
    const a = await service.create(product())
    const b = await service.create(product({ name: 'Bela Demo', nameHi: 'बेला', category: 'allergy', prescriptionClassification: 'prescription_only', stockQuantity: 0 }))
    for (const q of ['zOrA', 'ज़ोरा']) expect((await service.listCatalog({ ...filters, q })).items.map(x => x.id)).toEqual([a.id])
    expect((await service.listCatalog({ ...filters, q: 'Fictional Labs' })).total).toBe(2)
    expect((await service.listCatalog({ ...filters, category: 'allergy', prescriptionClassification: 'prescription_only', inStock: false })).items.map(x => x.id)).toEqual([b.id])
    expect((await service.listCatalog({ ...filters, inStock: true })).items.map(x => x.id)).toEqual([a.id])
    expect((await service.listCatalog({ ...filters, category: 'other', inStock: false })).total).toBe(0)
  })

  it('paginates deterministically by name then numeric ID, including equal names', async () => {
    const b = await service.create(product({ name: 'Bela' }))
    const a = await service.create(product({ name: 'Aro' }))
    const a2 = await service.create(product({ name: 'Aro', strength: '10 demo units' }))
    const first = await service.listCatalog({ limit: 2, offset: 0 })
    expect(first.items.map(x => x.id)).toEqual([a.id, a2.id])
    expect(first.total).toBe(3)
    expect((await service.listCatalog({ limit: 2, offset: 2 })).items.map(x => x.id)).toEqual([b.id])
    expect((await service.listCatalog({ limit: 2, offset: 99 })).items).toEqual([])
  })

  it('hides inactive products from catalog list and detail but allows Admin filtering', async () => {
    const row = await service.create(product({ isActive: false }))
    expect((await service.listCatalog(filters)).total).toBe(0)
    await expect(service.getCatalogItem(row.id)).rejects.toMatchObject({ status: 404, code: 'MEDICINE_NOT_FOUND' })
    expect((await service.listAdmin({ ...filters, isActive: false })).items[0]).toMatchObject({ id: row.id, isActive: false, isReferenced: false })
    expect((await service.listAdmin({ ...filters, isActive: true })).total).toBe(0)
  })

  it('rejects duplicate active identities, permits replacement, and rolls back conflicting reactivation', async () => {
    let row = await service.create(product())
    await expect(service.create(product({ name: ' zora demo ', manufacturer: 'fictional labs' }))).rejects.toMatchObject({ code: 'MEDICINE_IDENTITY_CONFLICT' })
    row = await update(row, { isActive: false })
    const replacement = await service.create(product())
    const before = await persisted(row.id)
    await expect(update(row, { isActive: true, stockQuantity: 999 })).rejects.toMatchObject({ code: 'MEDICINE_IDENTITY_CONFLICT' })
    expect(await persisted(row.id)).toEqual(before)
    expect((await service.listCatalog(filters)).items.map(x => x.id)).toEqual([replacement.id])
    expect(await update(row, { description: 'Still editable after rollback' })).toMatchObject({ description: 'Still editable after rollback' })
  })

  it.each(['prescription', 'order'])('protects %s referenced identity, allows permitted changes and exposes no clinical data', async reference => {
    let row = await service.create(product())
    if (reference === 'prescription') {
      await pool.query("INSERT INTO consultation_prescription_items (consultation_id,position,medicine_name,dosage,frequency,duration,medicine_id,authorized_quantity) VALUES ($1,0,'Private Rx','demo','demo','demo',$2,10)", [consultationId, row.id])
    } else {
      const order = (await pool.query("INSERT INTO medicine_orders (patient_id,idempotency_key,checkout_payload_hash,total_amount) VALUES ($1,'catalog-order-key-0001',$2,19.99) RETURNING id", [patientId, 'a'.repeat(64)])).rows[0].id
      await pool.query("INSERT INTO medicine_order_items (order_id,medicine_id,quantity,medicine_name_snapshot,manufacturer_snapshot,strength_snapshot,dosage_form_snapshot,selling_unit_snapshot,unit_price_snapshot,line_total,prescription_classification_snapshot) VALUES ($1,$2,1,'Zora Demo','Fictional Labs','5 demo units','tablet','tablet',19.99,19.99,'otc')", [order, row.id])
    }
    for (const changes of [{ name: 'Changed' }, { manufacturer: 'Changed' }, { strength: 'Changed' }, { dosageForm: 'capsule' }, { sellingUnit: 'capsule' }, { prescriptionClassification: 'prescription_only' }]) {
      const before = await persisted(row.id)
      await expect(update(row, { ...changes, stockQuantity: 100 })).rejects.toMatchObject({ code: 'MEDICINE_IN_USE' })
      expect(await persisted(row.id)).toEqual(before)
    }
    row = await update(row, { price: '20.01', stockQuantity: 6, description: 'Demo description', nameHi: 'डेमो', category: 'allergy' })
    expect(row).toMatchObject({ price: '20.01', stockQuantity: 6, isReferenced: true })
    expect(await persisted(row.id)).toMatchObject({ price: '20.01', stock_quantity: 6 })
    const publicRow = await service.getCatalogItem(row.id)
    expect(Object.keys(publicRow).sort()).toEqual(['id','name','nameHi','manufacturer','strength','dosageForm','category','description','descriptionHi','prescriptionClassification','sellingUnit','price','stockQuantity','imagePath','isActive','updatedAt'].sort())
    expect(JSON.stringify(await service.listAdmin(filters))).not.toContain('PRIVATE CLINICAL SENTINEL')
    expect(publicRow).not.toHaveProperty('isReferenced')
  })

  it('rejects stale tokens without changing persisted stock or timestamp', async () => {
    const old = await service.create(product())
    const current = await update(old, { stockQuantity: 4 })
    const before = await persisted(old.id)
    await expect(update(old, { stockQuantity: 99 })).rejects.toMatchObject({ code: 'MEDICINE_UPDATE_CONFLICT' })
    expect(await persisted(old.id)).toEqual(before)
    expect(current.updatedAt).not.toBe(old.updatedAt)
  })

  it('allows exactly one competing update with the same token and persists the winner', async () => {
    const row = await service.create(product())
    const results = await Promise.allSettled([update(row, { stockQuantity: 2 }), update(row, { stockQuantity: 3 })])
    expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(x => x.status === 'rejected').reason).toMatchObject({ code: 'MEDICINE_UPDATE_CONFLICT' })
    const winner = results.find(x => x.status === 'fulfilled').value
    expect((await persisted(row.id)).stock_quantity).toBe(winner.stockQuantity)
  })

  it('strictly advances microsecond tokens during rapid updates even when stored time is ahead of the clock', async () => {
    let row = await service.create(product())
    await pool.query("UPDATE medicines SET updated_at='2099-01-01T00:00:00.123456Z' WHERE id=$1", [row.id])
    row = await service.getCatalogItem(row.id)
    expect(row.updatedAt).toBe('2099-01-01T00:00:00.123456Z')
    const tokens = new Set([row.updatedAt])
    for (let i = 0; i < 20; i++) {
      const old = row
      row = await update(row, { stockQuantity: i })
      expect(row.updatedAt > old.updatedAt).toBe(true)
      expect(tokens.has(row.updatedAt)).toBe(false)
      tokens.add(row.updatedAt)
    }
    expect(tokens.size).toBe(21)
    expect((await persisted(row.id)).stock_quantity).toBe(19)
  })
})
