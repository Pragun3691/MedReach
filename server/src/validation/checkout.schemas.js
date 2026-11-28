import { z } from 'zod'
import { medicineIdSchema } from './marketplace.schemas.js'

const uniqueIds = values => new Set(values).size === values.length
export const eligibilityQuerySchema = z.object({
  medicineIds: z.string().transform(value => value.split(',')).pipe(z.array(medicineIdSchema).min(1).max(50).refine(uniqueIds, 'Medicine IDs must be unique')),
  appointmentId: medicineIdSchema.optional(),
}).strict()

export const checkoutPreviewSchema = z.object({
  items: z.array(z.object({ medicineId: medicineIdSchema, quantity: z.number().int().min(1).max(1000) }).strict())
    .min(1).max(50).refine(items => uniqueIds(items.map(item => item.medicineId)), 'Cart medicine IDs must be unique'),
}).strict()
