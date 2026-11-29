import { z } from 'zod'

function strictBoundedIntQuery(min, max, defaultValue) {
  return z.preprocess(
    value => (value === undefined ? defaultValue : value),
    z.any().transform((value, context) => {
      let parsed
      if (typeof value === 'number') {
        if (!Number.isSafeInteger(value)) {
          context.addIssue({ code: 'custom', message: 'Expected an integer' })
          return z.NEVER
        }
        parsed = value
      } else if (typeof value === 'string' && /^(?:0|[1-9]\d*)$/.test(value)) {
        parsed = Number(value)
      } else {
        context.addIssue({ code: 'custom', message: 'Expected a base-10 integer' })
        return z.NEVER
      }

      if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
        context.addIssue({ code: 'custom', message: `Expected an integer between ${min} and ${max}` })
        return z.NEVER
      }
      return parsed
    }),
  )
}

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid filter identifier')

export const publicMedicalNewsQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .max(120, 'Search query must be 120 characters or fewer')
    .refine(value => !/\p{Cc}/u.test(value), 'Control characters are not allowed')
    .transform(value => (value === '' ? undefined : value))
    .optional(),
  source: slugSchema.optional(),
  category: slugSchema.optional(),
  limit: strictBoundedIntQuery(1, 50, 12),
  offset: strictBoundedIntQuery(0, 1_000_000, 0),
}).strict()
