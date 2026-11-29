import { tryParseBigintId } from '../lib/marketplace-ids.js'
import { z } from 'zod'

function unicodeLength(value) {
  return [...value].length
}

function hasNoControlCharacters(value) {
  return !/\p{Cc}/u.test(value)
}

function hasNoDisallowedMultilineControlCharacters(value) {
  return [...value].every(character => !/\p{Cc}/u.test(character)
    || ['\n', '\r', '\t'].includes(character))
}

function parseStrictPositiveInt(value, context) {
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value > 0) return value
    context.addIssue({ code: 'custom', message: 'Expected a positive integer' })
    return z.NEVER
  }
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) {
    const parsed = Number(value)
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed
  }
  context.addIssue({ code: 'custom', message: 'Expected a positive base-10 integer' })
  return z.NEVER
}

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

const positiveIntId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
export const articleIdSchema = z.any().transform(parseStrictPositiveInt)
export const expectedVersionSchema = z.number().int().positive().max(2147483646)

export const articleLanguageSchema = z.enum(['en', 'hi'])
export const articleStatusSchema = z.enum([
  'draft',
  'pending_review',
  'rejected',
  'published',
  'archived',
])

const draftTitleSchema = z
  .string()
  .trim()
  .refine(value => unicodeLength(value) <= 180, 'Title must be 180 characters or fewer')
  .refine(hasNoControlCharacters, 'Control characters are not allowed')

const completeTitleSchema = z
  .string()
  .trim()
  .refine(value => unicodeLength(value) >= 5, 'Title must be at least 5 characters')
  .refine(value => unicodeLength(value) <= 180, 'Title must be 180 characters or fewer')
  .refine(hasNoControlCharacters, 'Control characters are not allowed')

const summarySchema = z
  .string()
  .trim()
  .refine(value => unicodeLength(value) <= 400, 'Summary must be 400 characters or fewer')
  .refine(hasNoControlCharacters, 'Control characters are not allowed')

const draftBodySchema = z
  .string()
  .refine(value => unicodeLength(value) <= 50000, 'Body must be 50,000 characters or fewer')
  .refine(hasNoDisallowedMultilineControlCharacters, 'Unsupported control characters are not allowed')

const completeBodySchema = draftBodySchema.refine(
  value => unicodeLength(value.trim()) >= 50,
  'Body must be at least 50 non-whitespace characters',
)

const coverImageAltSchema = z
  .string()
  .trim()
  .refine(value => unicodeLength(value) >= 1, 'Image alternative text cannot be blank')
  .refine(value => unicodeLength(value) <= 200, 'Image alternative text must be 200 characters or fewer')
  .refine(hasNoControlCharacters, 'Control characters are not allowed')
  .nullable()

const moderationReasonTextSchema = z
  .string()
  .trim()
  .refine(value => unicodeLength(value) >= 1, 'Reason is required')
  .refine(value => unicodeLength(value) <= 2000, 'Reason must be 2,000 characters or fewer')
  .refine(hasNoDisallowedMultilineControlCharacters, 'Unsupported control characters are not allowed')

export const createDraftArticleSchema = z.object({
  categoryId: positiveIntId.nullable().optional().default(null),
  language: articleLanguageSchema.optional().default('en'),
  title: draftTitleSchema.optional().default(''),
  summary: summarySchema.optional().default(''),
  bodyMarkdown: draftBodySchema.optional().default(''),
}).strict()

export const updateArticleSchema = z.object({
  version: expectedVersionSchema,
  categoryId: positiveIntId.nullable().optional(),
  language: articleLanguageSchema.optional(),
  title: draftTitleSchema.optional(),
  summary: summarySchema.optional(),
  bodyMarkdown: draftBodySchema.optional(),
  coverImageAlt: coverImageAltSchema.optional(),
}).strict().refine(
  value => [
    'categoryId',
    'language',
    'title',
    'summary',
    'bodyMarkdown',
    'coverImageAlt',
  ].some(field => Object.hasOwn(value, field)),
  'At least one editable field is required',
)

export const completeArticleSchema = z.object({
  categoryId: positiveIntId,
  language: articleLanguageSchema,
  title: completeTitleSchema,
  summary: summarySchema,
  bodyMarkdown: completeBodySchema,
  coverImageAlt: coverImageAltSchema.optional().default(null),
}).strict()

export const versionedArticleActionSchema = z.object({
  version: expectedVersionSchema,
}).strict()

export const moderationReasonSchema = z.object({
  version: expectedVersionSchema,
  reason: moderationReasonTextSchema,
}).strict()

export const publicArticleListQuerySchema = z.object({
  q: z.string().trim().min(1).max(120).refine(hasNoControlCharacters, 'Control characters are not allowed').optional(),
  category: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid category slug').max(60).optional(),
  language: articleLanguageSchema.optional(),
  authorId: z.any().transform((value, context) => { const id = tryParseBigintId(value); if (id) return id; context.addIssue({ code: 'custom', message: 'Invalid author identity' }); return z.NEVER }).optional(),
  limit: strictBoundedIntQuery(1, 50, 10),
  offset: strictBoundedIntQuery(0, 1000000, 0),
}).strict()

export const doctorArticleListQuerySchema = z.object({
  status: articleStatusSchema.optional(),
  limit: strictBoundedIntQuery(1, 50, 20),
  offset: strictBoundedIntQuery(0, 1000000, 0),
}).strict()

export const adminArticleListQuerySchema = z.object({
  status: articleStatusSchema.optional(),
  editedAfterPublish: z.enum(['true', 'false']).transform(value => value === 'true').optional(),
  limit: strictBoundedIntQuery(1, 100, 20),
  offset: strictBoundedIntQuery(0, 1000000, 0),
}).strict()

export const adminCoverQuerySchema = z.object({
  revisionNumber: articleIdSchema.optional(),
}).strict()

export const publicCoverQuerySchema = z.object({}).strict()
