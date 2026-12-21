import { z } from 'zod'

const positiveId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const idempotencyKey = z.string().trim().min(8).max(120)
const retryEvidence = z.enum(['unattempted', 'failed'])

export const paymentOrderCreateSchema = z.union([
  z.object({ slotId: positiveId, idempotencyKey: idempotencyKey.optional() }).strict(),
  z.object({ slotId: positiveId, idempotencyKey, resume: retryEvidence }).strict(),
  z.object({ slotId: positiveId, paymentId: positiveId, resume: retryEvidence }).strict(),
])

export const paymentReconcileSchema = z.union([
  z.object({ idempotencyKey }).strict(),
  z.object({ paymentId: positiveId, checkRetry: z.literal(true).optional() }).strict(),
])

export const paymentVerifySchema = z.object({
  razorpayOrderId: z.string().trim().min(5).max(100),
  razorpayPaymentId: z.string().trim().min(5).max(100),
  razorpaySignature: z.string().trim().regex(/^[a-f0-9]{64}$/i, 'Invalid payment signature format'),
}).strict()

export const paymentIdParamSchema = positiveId
