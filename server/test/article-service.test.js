import { describe, expect, it, vi } from 'vitest'
import { ZodError } from 'zod'
import { ArticleDataError } from '../src/data-access/article.repository.js'
import { AppError } from '../src/errors/app-error.js'
import { createArticleService } from '../src/services/article.service.js'
import {
  adminArticleListQuerySchema,
  articleIdSchema,
  completeArticleSchema,
  createDraftArticleSchema,
  moderationReasonSchema,
  publicArticleListQuerySchema,
  updateArticleSchema,
} from '../src/validation/article.schemas.js'

const validBody = 'A'.repeat(50)

describe('article validation schemas', () => {
  it('permits incomplete drafts and rejects unknown fields or mass-assignment keys', () => {
    expect(createDraftArticleSchema.parse({})).toEqual({
      categoryId: null,
      language: 'en',
      title: '',
      summary: '',
      bodyMarkdown: '',
    })

    expect(() => createDraftArticleSchema.parse({
      title: 'Draft',
      status: 'published',
    })).toThrow(ZodError)

    expect(() => createDraftArticleSchema.parse({
      authorDoctorId: 99,
    })).toThrow(ZodError)

    expect(() => updateArticleSchema.parse({
      version: 1,
      publishedAt: '2026-01-01T00:00:00Z',
    })).toThrow(ZodError)

    expect(() => updateArticleSchema.parse({ version: 1 })).toThrow(ZodError)
  })

  it('aligns Unicode character length checks for Hindi and rejects control/whitespace-only inputs', () => {
    const fiveHindiChars = 'मधुमे'
    expect([...fiveHindiChars]).toHaveLength(5)
    expect(() => completeArticleSchema.parse({
      categoryId: 1,
      language: 'hi',
      title: fiveHindiChars,
      summary: 'सारांश',
      bodyMarkdown: 'स्वास्थ्य '.repeat(10),
    })).not.toThrow()

    // 4 supplementary-plane emoji (4 Unicode codepoints, 8 UTF-16 code units) must fail 5-char min
    expect(() => completeArticleSchema.parse({
      categoryId: 1,
      language: 'en',
      title: '🩺🩺🩺🩺',
      summary: '',
      bodyMarkdown: validBody,
    })).toThrow(ZodError)

    // Whitespace-only body with spaces/tabs/newlines must fail 50-char min
    expect(() => completeArticleSchema.parse({
      categoryId: 1,
      language: 'en',
      title: 'Valid Title',
      summary: '',
      bodyMarkdown: '\t\n  Short  \r\n' + ' '.repeat(60),
    })).toThrow(ZodError)

    expect(() => createDraftArticleSchema.parse({
      title: 'Bad\u0007Title',
    })).toThrow(ZodError)

    expect(() => moderationReasonSchema.parse({
      version: 1,
      reason: '   \t\n  ',
    })).toThrow(ZodError)
  })

  it('strictly validates route/query IDs and pagination without coercing booleans, arrays, or non-decimal strings', () => {
    expect(articleIdSchema.parse('42')).toBe(42)
    expect(articleIdSchema.parse(42)).toBe(42)

    for (const invalidId of ['0', '-1', '1.5', '0x10', '1e2', ' 1 ', '01', true, false, [1], ['1'], {}, null, undefined]) {
      expect(() => articleIdSchema.parse(invalidId)).toThrow(ZodError)
    }

    expect(() => moderationReasonSchema.parse({ version: 0, reason: 'No' })).toThrow(ZodError)

    expect(publicArticleListQuerySchema.parse({ q: 'heart', limit: '5', offset: '10' })).toEqual({
      q: 'heart',
      limit: 5,
      offset: 10,
    })
    expect(() => publicArticleListQuerySchema.parse({ authorId: [1] })).toThrow(ZodError)
    expect(() => publicArticleListQuerySchema.parse({ limit: true })).toThrow(ZodError)
    expect(() => publicArticleListQuerySchema.parse({ offset: '0x10' })).toThrow(ZodError)
    expect(() => publicArticleListQuerySchema.parse({ status: 'draft' })).toThrow(ZodError)
    expect(adminArticleListQuerySchema.parse({ editedAfterPublish: 'true' })).toMatchObject({
      editedAfterPublish: true,
    })
  })
})

describe('article service behavior and DTO separation', () => {
  it('omits private fields from public DTOs and maps author specializations cleanly', async () => {
    const row = {
      id: '15',
      author_doctor_id: '7',
      published_at: '2026-10-01T10:00:00.000Z',
      updated_at: '2026-10-02T10:00:00.000Z',
      published_revision_number: 2,
      language: 'hi',
      title: 'दिल की सेहत',
      summary: 'रोज़ाना की आदतें',
      body_markdown: 'नियमित व्यायाम और संतुलित आहार '.repeat(5),
      cover_image_alt: 'Heart health',
      cover_image_key: 'articles/15/secret-key.webp',
      rejection_reason: 'Should never leak',
      archive_reason: 'Should never leak',
      author_email: 'private@example.test',
      category_id: '4',
      category_slug: 'heart-health',
      category_name_en: 'Heart Health',
      category_name_hi: 'हृदय स्वास्थ्य',
      author_full_name: 'Dr. Aditi Sharma',
      author_qualification: 'MBBS, MD',
      author_specializations: [{ id: '3', name: 'Cardiology' }],
    }

    const repository = {
      listPublic: vi.fn().mockResolvedValue({ rows: [row], total: 1 }),
      findPublicById: vi.fn().mockResolvedValue(row),
    }
    const service = createArticleService(repository)

    const listed = await service.listPublic({ language: 'hi' })
    expect(listed.total).toBe(1)
    expect(listed.items[0]).not.toHaveProperty('bodyMarkdown')
    expect(listed.items[0]).not.toHaveProperty('cover_image_key')
    expect(listed.items[0]).not.toHaveProperty('rejectionReason')
    expect(listed.items[0].author).not.toHaveProperty('email')

    const detail = await service.getPublicById(15)
    expect(detail.article).toMatchObject({
      id: 15,
      language: 'hi',
      title: 'दिल की सेहत',
      publishedRevisionNumber: 2,
      author: {
        id: 7,
        fullName: 'Dr. Aditi Sharma',
        qualification: 'MBBS, MD',
        specializations: [{ id: 3, name: 'Cardiology' }],
      },
    })
    expect(listed.items[0].hasCoverImage).toBe(true)
    expect(detail.article).not.toHaveProperty('rejectionReason')
    expect(detail.article).not.toHaveProperty('archiveReason')
    expect(detail.article.hasCoverImage).toBe(true)
    expect(detail.article).not.toHaveProperty('coverImageKey')
    expect(detail.article).not.toHaveProperty('cover_image_key')
  })

  it('validates merged article fields via unified update() and translates repository errors', async () => {
    const repository = {
      update: vi.fn(async (_doctorId, _id, { applyPublishedPatch }) => {
        applyPublishedPatch({
          category_id: 1,
          language: 'en',
          title: 'Existing Valid Title',
          summary: 'Summary',
          body_markdown: validBody,
          cover_image_alt: null,
        })
        throw new ArticleDataError('ARTICLE_CONFLICT')
      }),
      findForDoctor: vi.fn().mockResolvedValue(null),
      findPublicById: vi.fn().mockResolvedValue(null),
      approve: vi.fn().mockRejectedValue(new ArticleDataError('DOCTOR_UNAVAILABLE')),
    }
    const service = createArticleService(repository)

    await expect(service.update(10, 1, { version: 2, title: 'Hi' })).rejects.toThrow(ZodError)
    expect(repository.update).toHaveBeenCalledOnce()

    await expect(service.update(10, 1, { version: 2, title: 'Updated Valid Title' }))
      .rejects.toMatchObject({ status: 409, code: 'ARTICLE_CONFLICT' })

    await expect(service.getPublicById(999)).rejects.toBeInstanceOf(AppError)
    await expect(service.getPublicById(999)).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
    await expect(service.getForDoctor(10, 999)).rejects.toMatchObject({ status: 404, code: 'ARTICLE_NOT_FOUND' })
    await expect(service.approve(20, 1, { version: 2 })).rejects.toMatchObject({ status: 409, code: 'DOCTOR_UNAVAILABLE' })
  })
})
