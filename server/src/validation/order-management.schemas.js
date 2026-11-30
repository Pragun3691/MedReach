import { z } from 'zod'
import { medicineIdSchema } from './marketplace.schemas.js'

export const orderIdSchema = medicineIdSchema
export const orderListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  status: z.enum(['placed', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled']).optional(),
}).strict()
const reason = z.string().trim().min(1).max(1000)
export const patientOrderCancellationSchema = z.object({ reason: reason.optional() }).strict()
export const adminOrderCancellationSchema = z.object({ reason }).strict()
export const orderStatusSchema = z.object({ status: z.enum(['placed', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled']) }).strict()
