import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { MigrationBuilder } from 'node-pg-migrate'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { assertConnectedTestDatabase, assertSafeTestDatabaseUrl } from '../src/config/test-database.js'
import { createDatabaseConfig } from '../src/config/database.js'
import { up as upPublicDiscovery } from '../migrations/1788175200000_create-public-discovery-schema.js'
import { up as upAuthentication } from '../migrations/1788175300000_create-authentication-schema.js'
import { up as upAppointmentBooking } from '../migrations/1788175400000_create-appointment-booking-schema.js'
import { up as upConsultationLifecycle } from '../migrations/1788775500000_create-consultation-lifecycle.js'
import { up as upClinicalWorkspace } from '../migrations/1789375600000_add-consultation-clinical-workspace.js'
import { up as upSearchAliases } from '../migrations/1790000000000_add_search_aliases.js'
import { up as upRecurringAvailability } from '../migrations/1790100000000_add-recurring-availability-rules.js'
import { up as upAvailabilityExceptions } from '../migrations/1790200000000_add-availability-exceptions.js'
import { up as upExceptionGroups } from '../migrations/1790300000000_add-availability-exception-groups.js'
import { up as upDoctorVerification } from '../migrations/1790400000000_secure-doctor-verification.js'
import {
  down as downMarketplace,
  up as upMarketplace,
} from '../migrations/1792200000000_create-medicine-marketplace-schema.js'

const { Pool } = pg

function migrationSql(migration) {
  const pgm = new MigrationBuilder({
    query: () => { throw new Error('Migration SQL generation must not query a database') },
    select: () => { throw new Error('Migration SQL generation must not query a database') },
  }, undefined, false, console)
  migration(pgm)
  return pgm.getSql()
}

describe('medicine marketplace migration SQL', () => {
  it('creates marketplace tables, columns, snapshots, and constraints', () => {
    const sql = migrationSql(upMarketplace)

    expect(sql).toContain('CREATE TABLE "medicines"')
    expect(sql).toContain('"name_hi" varchar(200)')
    expect(sql).toContain('"manufacturer" varchar(160) NOT NULL')
    expect(sql).toContain('"description_hi" text')
    expect(sql).toContain("'tablet', 'capsule', 'bottle', 'tube', 'vial', 'sachet', 'inhaler', 'dropper', 'ampoule', 'unit'")
    expect(sql).not.toContain("'strip'")
    expect(sql).not.toContain("'pack'")
    expect(sql).toContain("<> 'NaN'::numeric")
    expect(sql).toContain('CREATE UNIQUE INDEX "medicines_active_identity_unique"')
    expect(sql).toContain('WHERE is_active = TRUE')

    expect(sql).toContain('ALTER TABLE "consultation_prescription_items"')
    expect(sql).toContain('"medicine_id" bigint REFERENCES "medicines" ON DELETE RESTRICT')
    expect(sql).toContain('"authorized_quantity" integer')
    expect(sql).toContain('consultation_prescription_items_catalog_auth_valid')
    expect(sql).toContain('consultation_prescription_items_medicine_idx')

    expect(sql).toContain('CREATE TABLE "medicine_orders"')
    expect(sql).toContain('REFERENCES patient_profiles(user_id) ON DELETE RESTRICT')
    expect(sql).toContain('"idempotency_key" varchar(100) NOT NULL')
    expect(sql).toContain('"checkout_payload_hash" char(64) NOT NULL')
    expect(sql).toContain('medicine_orders_patient_idempotency_unique')
    expect(sql).toContain('medicine_orders_cancellation_metadata_valid')

    expect(sql).toContain('CREATE TABLE "medicine_order_items"')
    expect(sql).toContain('"medicine_name_snapshot" varchar(200) NOT NULL')
    expect(sql).toContain('"medicine_name_hi_snapshot" varchar(200)')
    expect(sql).toContain('"manufacturer_snapshot" varchar(160) NOT NULL')
    expect(sql).toContain('"strength_snapshot" varchar(100) NOT NULL')
    expect(sql).toContain('"dosage_form_snapshot" varchar(40) NOT NULL')
    expect(sql).toContain('"selling_unit_snapshot" varchar(30) NOT NULL')
    expect(sql).toContain('"unit_price_snapshot" numeric(10,2) NOT NULL')
    expect(sql).toContain('"line_total" numeric(10,2) NOT NULL')
    expect(sql).toContain('"prescription_classification_snapshot" varchar(20) NOT NULL')
    expect(sql).toContain('medicine_order_items_order_medicine_unique')

    expect(sql).toContain('CREATE TABLE "medicine_prescription_allocations"')
    expect(sql).toContain('REFERENCES "medicine_order_items" ON DELETE RESTRICT')
    expect(sql).toContain('REFERENCES "consultation_prescription_items" ON DELETE RESTRICT')
    expect(sql).toContain('"released_at" timestamptz')
    expect(sql).toContain('medicine_prescription_allocations_pair_unique')
    expect(sql).toContain('medicine_prescription_allocations_active_rx_idx')
    expect(sql).toContain('WHERE released_at IS NULL')
  })

  it('reverses in reverse dependency order without touching existing clinical rows', () => {
    const sql = migrationSql(downMarketplace)

    const dropAlloc = sql.indexOf('DROP TABLE "medicine_prescription_allocations"')
    const dropOrderItems = sql.indexOf('DROP TABLE "medicine_order_items"')
    const dropOrders = sql.indexOf('DROP TABLE "medicine_orders"')
    const dropCols = sql.indexOf('ALTER TABLE "consultation_prescription_items"')
    const dropMedicines = sql.indexOf('DROP TABLE "medicines"')

    expect(dropAlloc).toBeGreaterThan(-1)
    expect(dropAlloc).toBeLessThan(dropOrderItems)
    expect(dropOrderItems).toBeLessThan(dropOrders)
    expect(dropOrders).toBeLessThan(dropCols)
    expect(dropCols).toBeLessThan(dropMedicines)
    expect(sql).not.toContain('DELETE FROM')
  })
})

const databaseUrl = process.env.TEST_DATABASE_URL
const describeWithPostgres = databaseUrl ? describe : describe.skip
const validHash = 'a'.repeat(64)
const validIdempotencyKey = 'checkout-key-000001'

describeWithPostgres('medicine marketplace migration PostgreSQL constraints', () => {
  let pool
  let client
  let schema
  let patientId
  let consultationId
  let manualPrescriptionItemId
  let activeMedicineId
  let orderId
  let orderItemId

  beforeAll(async () => {
    assertSafeTestDatabaseUrl(databaseUrl)

    pool = new Pool({
      ...createDatabaseConfig({ ...process.env, DATABASE_URL: databaseUrl }),
      statement_timeout: 5000,
    })
    await assertConnectedTestDatabase(pool)
    client = await pool.connect()
    schema = `marketplace_migration_${randomUUID().replaceAll('-', '')}`
    await client.query(`CREATE SCHEMA "${schema}"`)
    await client.query(`SET search_path TO "${schema}"`)

    for (const migration of [
      upPublicDiscovery,
      upAuthentication,
      upAppointmentBooking,
      upConsultationLifecycle,
      upClinicalWorkspace,
      upSearchAliases,
      upRecurringAvailability,
      upAvailabilityExceptions,
      upExceptionGroups,
      upDoctorVerification,
    ]) {
      await client.query(migrationSql(migration))
    }

    const doctor = await client.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Marketplace Doctor', $1, 'test-only', 'doctor') RETURNING id`,
      [`rx-doc-${randomUUID()}@example.test`],
    )
    const doctorId = doctor.rows[0].id
    await client.query(`INSERT INTO doctor_profiles (user_id, qualification) VALUES ($1, 'MBBS')`, [doctorId])

    const patient = await client.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ('Marketplace Patient', $1, 'test-only', 'patient') RETURNING id`,
      [`rx-patient-${randomUUID()}@example.test`],
    )
    patientId = patient.rows[0].id
    await client.query('INSERT INTO patient_profiles (user_id) VALUES ($1)', [patientId])

    const block = await client.query(
      `INSERT INTO availability_blocks (doctor_id, start_at, end_at)
       VALUES ($1, '2026-10-01T09:00:00+05:30', '2026-10-01T10:00:00+05:30')
       RETURNING id`,
      [doctorId],
    )
    const slot = await client.query(
      `INSERT INTO slots (availability_block_id, start_at, end_at)
       VALUES ($1, '2026-10-01T09:00:00+05:30', '2026-10-01T09:30:00+05:30')
       RETURNING id`,
      [block.rows[0].id],
    )
    const appointment = await client.query(
      `INSERT INTO appointments (patient_id, slot_id, status) VALUES ($1, $2, 'completed') RETURNING id`,
      [patientId, slot.rows[0].id],
    )
    const consultation = await client.query(
      `INSERT INTO consultations (appointment_id, started_at, finished_at)
       VALUES ($1, current_timestamp - interval '1 hour', current_timestamp)
       RETURNING id`,
      [appointment.rows[0].id],
    )
    consultationId = consultation.rows[0].id

    const manualItem = await client.query(
      `INSERT INTO consultation_prescription_items (
         consultation_id, position, medicine_name, dosage, frequency, duration, instructions
       ) VALUES ($1, 0, 'Manual Legacy Medicine', '500 mg', 'Twice daily', '5 days', 'After meals')
       RETURNING id`,
      [consultationId],
    )
    manualPrescriptionItemId = manualItem.rows[0].id

    await client.query(migrationSql(upMarketplace))
  })

  afterAll(async () => {
    if (!client) return
    try {
      await assertConnectedTestDatabase(client)
      await client.query('RESET search_path')
      await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    } finally {
      client.release()
      await pool.end()
    }
  })

  it('preserves existing manual prescription items with null catalog links', async () => {
    const result = await client.query(
      `SELECT id, medicine_name, medicine_id, authorized_quantity
       FROM consultation_prescription_items WHERE id = $1`,
      [manualPrescriptionItemId],
    )
    expect(result.rows[0]).toEqual({
      id: manualPrescriptionItemId,
      medicine_name: 'Manual Legacy Medicine',
      medicine_id: null,
      authorized_quantity: null,
    })
  })

  it('enforces medicine constraints, rejects NaN/negative values, and allows replacement of deactivated products', async () => {
    await expect(client.query(
      `INSERT INTO medicines (
         name, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity
       ) VALUES ('Invalid Unit Med', 'Aarogya Labs', '500 mg', 'tablet', 'pain_fever', 'otc', 'strip', 10.00, 5)`,
    )).rejects.toMatchObject({ code: '23514' })

    await expect(client.query(
      `INSERT INTO medicines (
         name, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity
       ) VALUES ('Negative Stock Med', 'Aarogya Labs', '500 mg', 'tablet', 'pain_fever', 'otc', 'tablet', 10.00, -1)`,
    )).rejects.toMatchObject({ code: '23514' })

    for (const invalidPrice of ['-1.00', 'NaN']) {
      await expect(client.query(
        `INSERT INTO medicines (
           name, manufacturer, strength, dosage_form, category,
           prescription_classification, selling_unit, price, stock_quantity
         ) VALUES ('Bad Price Med', 'Aarogya Labs', '500 mg', 'tablet', 'pain_fever', 'otc', 'tablet', $1::numeric, 5)`,
        [invalidPrice],
      )).rejects.toMatchObject({ code: '23514' })
    }

    const inserted = await client.query(
      `INSERT INTO medicines (
         name, name_hi, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity
       ) VALUES (
         'Amoxivance', 'एमोक्सीवांस', 'VedaCare Formulations', '500 mg', 'capsule', 'antibiotic',
         'prescription_only', 'capsule', 12.75, 40
       ) RETURNING id`,
    )
    activeMedicineId = inserted.rows[0].id

    await expect(client.query(
      `INSERT INTO medicines (
         name, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity
       ) VALUES (
         '  amoxivance ', 'vedacare formulations', '500 MG', 'capsule', 'antibiotic',
         'prescription_only', 'capsule', 14.00, 10
       )`,
    )).rejects.toMatchObject({ code: '23505' })

    const oldDeactivated = await client.query(
      `INSERT INTO medicines (
         name, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity, is_active
       ) VALUES (
         'VitaShield D3', 'Swasthya Remedies', '1000 IU', 'capsule', 'vitamins',
         'otc', 'capsule', 11.00, 5, FALSE
       ) RETURNING id`,
    )

    await expect(client.query(
      `INSERT INTO medicines (
         name, manufacturer, strength, dosage_form, category,
         prescription_classification, selling_unit, price, stock_quantity, is_active
       ) VALUES (
         'VitaShield D3', 'Swasthya Remedies', '1000 IU', 'capsule', 'vitamins',
         'otc', 'capsule', 12.00, 20, TRUE
       )`,
    )).resolves.toMatchObject({ rowCount: 1 })

    await expect(client.query(
      'UPDATE medicines SET is_active = TRUE WHERE id = $1',
      [oldDeactivated.rows[0].id],
    )).rejects.toMatchObject({ code: '23505' })
  })

  it('enforces catalog-linked prescription authorization and order/allocation constraints', async () => {
    await expect(client.query(
      `INSERT INTO consultation_prescription_items (
         consultation_id, position, medicine_name, dosage, frequency, duration, medicine_id, authorized_quantity
       ) VALUES ($1, 1, 'Manual With Qty', '500 mg', 'OD', '5 days', NULL, 5)`,
      [consultationId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(client.query(
      `INSERT INTO consultation_prescription_items (
         consultation_id, position, medicine_name, dosage, frequency, duration, medicine_id, authorized_quantity
       ) VALUES ($1, 1, 'Amoxivance', '500 mg', 'TID', '5 days', $2, NULL)`,
      [consultationId, activeMedicineId],
    )).rejects.toMatchObject({ code: '23514' })

    await expect(client.query(
      `INSERT INTO consultation_prescription_items (
         consultation_id, position, medicine_name, dosage, frequency, duration, medicine_id, authorized_quantity
       ) VALUES ($1, 1, 'Amoxivance', '500 mg', 'TID', '5 days', $2, 0)`,
      [consultationId, activeMedicineId],
    )).rejects.toMatchObject({ code: '23514' })

    const rxItem = await client.query(
      `INSERT INTO consultation_prescription_items (
         consultation_id, position, medicine_name, dosage, frequency, duration, medicine_id, authorized_quantity
       ) VALUES ($1, 1, 'Amoxivance', '500 mg', 'TID', '5 days', $2, 15)
       RETURNING id`,
      [consultationId, activeMedicineId],
    )
    const catalogPrescriptionItemId = rxItem.rows[0].id

    await expect(client.query(
      `INSERT INTO medicine_orders (patient_id, idempotency_key, checkout_payload_hash, total_amount)
       VALUES ($1, $2, $3, 'NaN'::numeric)`,
      [patientId, 'bad-nan-total-0001', validHash],
    )).rejects.toMatchObject({ code: '23514' })

    const createdOrder = await client.query(
      `INSERT INTO medicine_orders (patient_id, idempotency_key, checkout_payload_hash, total_amount)
       VALUES ($1, $2, $3, 127.50) RETURNING id`,
      [patientId, validIdempotencyKey, validHash],
    )
    orderId = createdOrder.rows[0].id

    await expect(client.query(
      `INSERT INTO medicine_orders (patient_id, idempotency_key, checkout_payload_hash, total_amount)
       VALUES ($1, $2, $3, 127.50)`,
      [patientId, validIdempotencyKey, validHash],
    )).rejects.toMatchObject({ code: '23505' })

    await expect(client.query(
      `INSERT INTO medicine_order_items (
         order_id, medicine_id, quantity, medicine_name_snapshot, manufacturer_snapshot,
         strength_snapshot, dosage_form_snapshot, selling_unit_snapshot,
         unit_price_snapshot, line_total, prescription_classification_snapshot
       ) VALUES (
         $1, $2, 10, 'Amoxivance', 'VedaCare Formulations', '500 mg', 'capsule', 'capsule',
         12.75, 100.00, 'prescription_only'
       )`,
      [orderId, activeMedicineId],
    )).rejects.toMatchObject({ code: '23514' })

    const createdOrderItem = await client.query(
      `INSERT INTO medicine_order_items (
         order_id, medicine_id, quantity, medicine_name_snapshot, medicine_name_hi_snapshot,
         manufacturer_snapshot, strength_snapshot, dosage_form_snapshot, selling_unit_snapshot,
         unit_price_snapshot, line_total, prescription_classification_snapshot
       ) VALUES (
         $1, $2, 10, 'Amoxivance', 'एमोक्सीवांस', 'VedaCare Formulations', '500 mg', 'capsule', 'capsule',
         12.75, 127.50, 'prescription_only'
       ) RETURNING id`,
      [orderId, activeMedicineId],
    )
    orderItemId = createdOrderItem.rows[0].id

    await expect(client.query(
      `INSERT INTO medicine_prescription_allocations (order_item_id, prescription_item_id, allocated_quantity)
       VALUES ($1, $2, 0)`,
      [orderItemId, catalogPrescriptionItemId],
    )).rejects.toMatchObject({ code: '23514' })

    await client.query(
      `INSERT INTO medicine_prescription_allocations (order_item_id, prescription_item_id, allocated_quantity)
       VALUES ($1, $2, 10)`,
      [orderItemId, catalogPrescriptionItemId],
    )

    await expect(client.query(
      'DELETE FROM consultation_prescription_items WHERE id = $1',
      [catalogPrescriptionItemId],
    )).rejects.toMatchObject({ code: expect.stringMatching(/^23(?:001|503)$/) })

    await expect(client.query(
      'DELETE FROM medicines WHERE id = $1',
      [activeMedicineId],
    )).rejects.toMatchObject({ code: expect.stringMatching(/^23(?:001|503)$/) })
  })

  it('reverses cleanly and preserves pre-existing manual prescriptions', async () => {
    await client.query(migrationSql(downMarketplace))

    const result = await client.query(
      `SELECT
         to_regclass($2) AS medicines_table,
         to_regclass($3) AS orders_table,
         to_regclass($4) AS order_items_table,
         to_regclass($5) AS allocations_table,
         EXISTS (SELECT 1 FROM consultation_prescription_items WHERE id = $1) AS manual_item_exists`,
      [
        manualPrescriptionItemId,
        `${schema}.medicines`,
        `${schema}.medicine_orders`,
        `${schema}.medicine_order_items`,
        `${schema}.medicine_prescription_allocations`,
      ],
    )
    expect(result.rows[0]).toEqual({
      allocations_table: null,
      manual_item_exists: true,
      medicines_table: null,
      order_items_table: null,
      orders_table: null,
    })
  })
})
