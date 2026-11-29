import { z } from 'zod'
import { medicineIdSchema } from './marketplace.schemas.js'
import { formatPaiseToMoney, parseMoneyToPaise } from '../lib/marketplace-money.js'

const uniqueIds = values => new Set(values).size === values.length
export const reconcileOrderSchema = z.object({
  idempotencyKey: z.string().min(16).max(100).refine(value => value.trim() === value, 'Key must not have surrounding whitespace'),
}).strict()
export const prescriptionSyncQuerySchema = z.object({
  after: medicineIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(50),
}).strict()
export const eligibilityQuerySchema = z.object({
  medicineIds: z.string().transform(value => value.split(',')).pipe(z.array(medicineIdSchema).min(1).max(50).refine(uniqueIds, 'Medicine IDs must be unique')),
  appointmentId: medicineIdSchema.optional(),
}).strict()

const confirmedMoney = z.string().transform((value, context) => {
  try { return formatPaiseToMoney(parseMoneyToPaise(value)) } catch (error) {
    context.addIssue({ code: 'custom', message: error.message })
    return z.NEVER
  }
})
export const placeOrderSchema = z.object({
  idempotencyKey: z.string().min(16).max(100).refine(value => value.trim() === value && value.trim().length > 0, 'Key must not have surrounding whitespace'),
  expectedTotalAmount: confirmedMoney,
  items: z.array(z.object({ medicineId: medicineIdSchema, quantity: z.number().int().min(1).max(1000), expectedUnitPrice: confirmedMoney }).strict())
    .min(1).max(50).refine(items => uniqueIds(items.map(item => item.medicineId)), 'Cart medicine IDs must be unique'),
}).strict()

export const checkoutPreviewSchema = z.object({
  items: z.array(z.object({ medicineId: medicineIdSchema, quantity: z.number().int().min(1).max(1000) }).strict())
    .min(1).max(50).refine(items => uniqueIds(items.map(item => item.medicineId)), 'Cart medicine IDs must be unique'),
}).strict()
