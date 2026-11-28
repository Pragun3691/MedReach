import { getPool } from '../db/pool.js'
import { AppError } from '../errors/app-error.js'

const medicineColumns = `m.id, m.name, m.name_hi, m.manufacturer, m.strength, m.dosage_form,
  m.category, m.description, m.description_hi, m.prescription_classification, m.selling_unit,
  m.price, m.stock_quantity, m.image_path, m.is_active, m.created_at,
  to_char(m.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`

const referencedSql = `EXISTS (SELECT 1 FROM consultation_prescription_items cpi WHERE cpi.medicine_id = m.id)
  OR EXISTS (SELECT 1 FROM medicine_order_items moi WHERE moi.medicine_id = m.id)`

function queryConditions(filters, { admin }) {
  const conditions = admin ? ['TRUE'] : ['m.is_active = TRUE']
  const values = []
  const add = value => { values.push(value); return `$${values.length}` }
  if (filters.q) {
    const value = add(filters.q)
    conditions.push(`(m.name ILIKE '%' || ${value} || '%' OR m.name_hi ILIKE '%' || ${value} || '%' OR m.manufacturer ILIKE '%' || ${value} || '%')`)
  }
  if (filters.category) conditions.push(`m.category = ${add(filters.category)}`)
  if (filters.prescriptionClassification) conditions.push(`m.prescription_classification = ${add(filters.prescriptionClassification)}`)
  if (filters.inStock !== undefined) conditions.push(`m.stock_quantity ${filters.inStock ? '>' : '='} 0`)
  if (admin && filters.isActive !== undefined) conditions.push(`m.is_active = ${add(filters.isActive)}`)
  return { where: conditions.join(' AND '), values }
}

function conflict(error) {
  if (error?.code === '23505') return new AppError(409, 'MEDICINE_IDENTITY_CONFLICT', 'An active medicine with this identity already exists.')
  return error
}

export function createMedicineRepository(databaseProvider = getPool) {
  async function transaction(work) {
    const client = await databaseProvider().connect()
    try {
      await client.query('BEGIN')
      const value = await work(client)
      await client.query('COMMIT')
      return value
    } catch (error) {
      await client.query('ROLLBACK')
      throw conflict(error)
    } finally { client.release() }
  }

  return {
    async list(filters, { admin = false } = {}) {
      const database = databaseProvider()
      const { where, values } = queryConditions(filters, { admin })
      const total = await database.query(`SELECT COUNT(*) AS total FROM medicines m WHERE ${where}`, values)
      const rows = await database.query(
        `SELECT ${medicineColumns}${admin ? `, (${referencedSql}) AS is_referenced` : ''}
         FROM medicines m WHERE ${where}
         ORDER BY lower(m.name) ASC, m.id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, filters.limit, filters.offset],
      )
      return { rows: rows.rows, total: Number(total.rows[0].total) }
    },

    async findActive(id) {
      const result = await databaseProvider().query(`SELECT ${medicineColumns} FROM medicines m WHERE m.id = $1 AND m.is_active = TRUE`, [id])
      return result.rows[0] ?? null
    },

    async create(input) {
      const keys = ['name', 'nameHi', 'manufacturer', 'strength', 'dosageForm', 'category', 'description', 'descriptionHi', 'prescriptionClassification', 'sellingUnit', 'price', 'stockQuantity', 'imagePath', 'isActive']
      const columns = ['name', 'name_hi', 'manufacturer', 'strength', 'dosage_form', 'category', 'description', 'description_hi', 'prescription_classification', 'selling_unit', 'price', 'stock_quantity', 'image_path', 'is_active']
      try {
        const result = await databaseProvider().query(
          `INSERT INTO medicines AS m (${columns.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING ${medicineColumns}`,
          keys.map(key => input[key]),
        )
        return result.rows[0]
      } catch (error) { throw conflict(error) }
    },

    async update(id, input, identityFields) {
      return transaction(async client => {
        const current = await client.query(`SELECT ${medicineColumns}, (${referencedSql}) AS is_referenced FROM medicines m WHERE m.id = $1 FOR UPDATE`, [id])
        const row = current.rows[0]
        if (!row) throw new AppError(404, 'MEDICINE_NOT_FOUND', 'Medicine not found.')
        // Refresh after acquiring the lock: a clinical save may have committed while we waited.
        row.is_referenced = (await client.query(`SELECT (${referencedSql}) AS is_referenced FROM medicines m WHERE m.id = $1`, [id])).rows[0].is_referenced
        if (row.updated_at !== input.expectedUpdatedAt) throw new AppError(409, 'MEDICINE_UPDATE_CONFLICT', 'This medicine has changed. Reload it before updating.')
        const rowFields = {
          dosageForm: 'dosage_form',
          sellingUnit: 'selling_unit',
          prescriptionClassification: 'prescription_classification',
        }
        if (row.is_referenced && identityFields.some(field => input[field] !== undefined && input[field] !== row[rowFields[field] ?? field])) {
          throw new AppError(409, 'MEDICINE_IN_USE', 'Referenced medicine identity fields cannot be changed.')
        }
        const map = { nameHi: 'name_hi', dosageForm: 'dosage_form', descriptionHi: 'description_hi', prescriptionClassification: 'prescription_classification', sellingUnit: 'selling_unit', stockQuantity: 'stock_quantity', imagePath: 'image_path', isActive: 'is_active' }
        const fields = Object.keys(input).filter(key => key !== 'expectedUpdatedAt')
        const assignments = fields.map((field, index) => `${map[field] ?? field.replace(/[A-Z]/g, character => `_${character.toLowerCase()}`)} = $${index + 2}`)
        assignments.push("updated_at = GREATEST(clock_timestamp(), m.updated_at + interval '1 microsecond')")
        const result = await client.query(`UPDATE medicines m SET ${assignments.join(', ')} WHERE m.id = $1 RETURNING ${medicineColumns}, (${referencedSql}) AS is_referenced`, [id, ...fields.map(field => input[field])])
        return result.rows[0]
      })
    },
  }
}

export const medicineRepository = createMedicineRepository()
