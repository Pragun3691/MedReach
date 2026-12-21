import { z } from 'zod'

export const documentIdSchema = z.coerce.number().int().positive()

export const appointmentDocumentBatchSchema = z.strictObject({
  documentIds: z.array(z.number().int().positive()).min(1).max(10)
    .refine(ids => new Set(ids).size === ids.length, 'Document IDs must be unique'),
})
