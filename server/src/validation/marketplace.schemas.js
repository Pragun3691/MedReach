import { z } from 'zod'
import { parseBigintId } from '../lib/marketplace-ids.js'
import { formatPaiseToMoney, parseMoneyToPaise } from '../lib/marketplace-money.js'

const categories = ['pain_fever', 'antibiotic', 'allergy', 'digestive', 'respiratory', 'cardiac', 'diabetes', 'dermatology', 'vitamins', 'eye_ear', 'other']
const dosageForms = ['tablet', 'capsule', 'syrup', 'suspension', 'drops', 'ointment', 'cream', 'gel', 'inhaler', 'injection', 'powder', 'solution', 'other']
const sellingUnits = ['tablet', 'capsule', 'bottle', 'tube', 'vial', 'sachet', 'inhaler', 'dropper', 'ampoule', 'unit']
const classifications = ['otc', 'prescription_only']

export const medicineIdSchema = z.string().transform((value, context) => {
  try { return parseBigintId(value) } catch (error) {
    context.addIssue({ code: 'custom', message: error.message })
    return z.NEVER
  }
})

const text = (max) => z.string().trim().min(1).max(max)
const optionalText = (max) => z.string().trim().min(1).max(max).nullable().optional()
const money = z.string().transform((value, context) => {
  try { return formatPaiseToMoney(parseMoneyToPaise(value)) } catch (error) {
    context.addIssue({ code: 'custom', message: error.message })
    return z.NEVER
  }
})
const imagePath = z.string().regex(/^\/images\/medicines\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(svg|png|webp|jpe?g)$/, 'Image path must be a supported local medicine asset').max(255).nullable().optional()
const booleanQuery = z.enum(['true', 'false']).transform(value => value === 'true')
const pagination = {
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).default(0),
}

const catalogFilters = {
  q: z.string().trim().min(1).max(120).optional(),
  category: z.enum(categories).optional(),
  prescriptionClassification: z.enum(classifications).optional(),
  inStock: booleanQuery.optional(),
  ...pagination,
}

export const medicineCatalogQuerySchema = z.object(catalogFilters).strict()
export const adminMedicineCatalogQuerySchema = z.object({
  ...catalogFilters,
  isActive: booleanQuery.optional(),
}).strict()

const productFields = {
  name: text(200),
  nameHi: optionalText(200),
  manufacturer: text(160),
  strength: text(100),
  dosageForm: z.enum(dosageForms),
  category: z.enum(categories),
  description: optionalText(4000),
  descriptionHi: optionalText(4000),
  prescriptionClassification: z.enum(classifications),
  sellingUnit: z.enum(sellingUnits),
  price: money,
  stockQuantity: z.number().int().min(0).max(2_147_483_647),
  imagePath,
  isActive: z.boolean(),
}

export const createMedicineSchema = z.object(productFields).strict()

export const updateMedicineSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  ...Object.fromEntries(Object.entries(productFields).map(([key, value]) => [key, value.optional()])),
}).strict().superRefine((value, context) => {
  if (Object.keys(value).length === 1) context.addIssue({ code: 'custom', message: 'Provide at least one medicine field to update' })
})
