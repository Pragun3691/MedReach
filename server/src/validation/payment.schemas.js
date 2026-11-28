import { z } from 'zod'

const positiveId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)

export const paymentOrderCreateSchema = z.object({
  slotId: positiveId,
  idempotencyKey: z.string().trim().min(8).max(120).optional(),
}).strict()

export const paymentVerifySchema = z.object({
  razorpayOrderId: z.string().trim().min(5).max(100),
  razorpayPaymentId: z.string().trim().min(5).max(100),
  razorpaySignature: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Invalid payment signature format'),
}).strict()

export const paymentIdParamSchema = positiveId
