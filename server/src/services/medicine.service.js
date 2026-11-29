import { medicineRepository } from '../data-access/medicine.repository.js'
import { AppError } from '../errors/app-error.js'
import { formatPaiseToMoney, parseMoneyToPaise } from '../lib/marketplace-money.js'

const identityFields = ['name', 'manufacturer', 'strength', 'dosageForm', 'sellingUnit', 'prescriptionClassification']

function mapMedicine(row, { admin = false } = {}) {
  const medicine = {
    id: String(row.id), name: row.name, nameHi: row.name_hi, manufacturer: row.manufacturer,
    strength: row.strength, dosageForm: row.dosage_form, category: row.category,
    description: row.description, descriptionHi: row.description_hi,
    prescriptionClassification: row.prescription_classification, sellingUnit: row.selling_unit,
    price: formatPaiseToMoney(parseMoneyToPaise(String(row.price))), stockQuantity: row.stock_quantity,
    imagePath: row.image_path, isActive: row.is_active, updatedAt: row.updated_at,
  }
  return admin ? { ...medicine, isReferenced: row.is_referenced } : medicine
}

export function createMedicineService(repository = medicineRepository) {
  return {
    async listCatalog(filters) {
      const result = await repository.list(filters)
      return { items: result.rows.map(row => mapMedicine(row)), limit: filters.limit, offset: filters.offset, total: result.total }
    },
    async getCatalogItem(id) {
      const row = await repository.findActive(id)
      if (!row) throw new AppError(404, 'MEDICINE_NOT_FOUND', 'Medicine not found.')
      return mapMedicine(row)
    },
    async listAdmin(filters) {
      const result = await repository.list(filters, { admin: true })
      return { items: result.rows.map(row => mapMedicine(row, { admin: true })), limit: filters.limit, offset: filters.offset, total: result.total }
    },
    async create(input) { return mapMedicine(await repository.create(input), { admin: true }) },
    async update(id, input) { return mapMedicine(await repository.update(id, input, identityFields), { admin: true }) },
  }
}

export const medicineService = createMedicineService()
