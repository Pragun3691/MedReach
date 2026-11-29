import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  approveAdminArticle,
  archiveAdminArticle,
  createDoctorArticleDraft,
  getAdminArticle,
  getAdminArticleCoverUrl,
  getDoctorArticle,
  getDoctorArticleCoverUrl,
  getPublicArticle,
  getPublicArticleCoverUrl,
  listAdminArticleModerationEvents,
  listAdminArticleRevisions,
  listAdminArticles,
  listArticleCategories,
  listDoctorArticles,
  listPublicArticles,
  rejectAdminArticle,
  removeDoctorArticleCover,
  submitDoctorArticle,
  updateDoctorArticle,
  uploadDoctorArticleCover,
  withdrawDoctorArticle,
} from './articleApi.js'

afterEach(() => {
  vi.unstubAllGlobals()
})

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('articleApi read endpoints', () => {
  it('lists bilingual categories with AbortSignal forwarding', async () => {
    const signal = new AbortController().signal
    const payload = {
      items: [{ id: 1, slug: 'nutrition', nameEn: 'Nutrition', nameHi: 'पोषण', displayOrder: 1 }],
    }
    const fetch = vi.fn().mockResolvedValue(jsonResponse(payload))
    vi.stubGlobal('fetch', fetch)

    await expect(listArticleCategories(signal)).resolves.toEqual(payload)
    expect(fetch).toHaveBeenCalledWith(
      '/api/articles/categories',
      expect.objectContaining({ credentials: 'include', signal }),
    )
  })

  it('lists public articles with encoded query parameters and pagination contract', async () => {
    const signal = new AbortController().signal
    const payload = { items: [{ id: 10, title: 'Heart Health' }], total: 1, limit: 10, offset: 20 }
    const fetch = vi.fn().mockResolvedValue(jsonResponse(payload))
    vi.stubGlobal('fetch', fetch)

    await expect(
      listPublicArticles({
        q: 'blood pressure & diet',
        category: 'heart-care',
        language: 'en',
        authorId: 7,
        limit: 10,
        offset: 20,
        signal,
      }),
    ).resolves.toEqual(payload)

    expect(fetch).toHaveBeenCalledWith(
      '/api/articles?q=blood+pressure+%26+diet&category=heart-care&language=en&authorId=7&limit=10&offset=20',
      expect.objectContaining({ credentials: 'include', signal }),
    )
  })

  it('omits unset public query parameters and fetches public article detail by encoded id', async () => {
    const signal = new AbortController().signal
    const listPayload = { items: [], total: 0, limit: 10, offset: 0 }
    const detailPayload = { article: { id: 42, bodyMarkdown: '# Heading', publishedRevisionNumber: 2 } }
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(listPayload))
      .mockResolvedValueOnce(jsonResponse(detailPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(listPublicArticles({ signal })).resolves.toEqual(listPayload)
    expect(fetch.mock.calls[0][0]).toBe('/api/articles')

    await expect(getPublicArticle('42/extra', signal)).resolves.toEqual(detailPayload)
    expect(fetch.mock.calls[1]).toEqual([
      '/api/articles/42%2Fextra',
      expect.objectContaining({ credentials: 'include', signal }),
    ])
  })

  it('lists and fetches doctor articles with private pagination contract and AbortSignal', async () => {
    const signal = new AbortController().signal
    const listPayload = { items: [{ id: 5, status: 'draft', version: 1 }], hasMore: true }
    const detailPayload = { article: { id: 5, status: 'draft', version: 1, lastEditedAfterPublishAt: null } }
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(listPayload))
      .mockResolvedValueOnce(jsonResponse(listPayload))
      .mockResolvedValueOnce(jsonResponse(detailPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(listDoctorArticles({ signal })).resolves.toEqual(listPayload)
    expect(fetch.mock.calls[0]).toEqual([
      '/api/doctors/me/articles',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(listDoctorArticles({ status: 'draft', limit: 20, offset: 0, signal })).resolves.toEqual(listPayload)
    expect(fetch.mock.calls[1]).toEqual([
      '/api/doctors/me/articles?status=draft&limit=20&offset=0',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(getDoctorArticle(5, signal)).resolves.toEqual(detailPayload)
    expect(fetch.mock.calls[2]).toEqual([
      '/api/doctors/me/articles/5',
      expect.objectContaining({ credentials: 'include', signal }),
    ])
  })

  it('lists and fetches admin articles, revisions, and moderation events', async () => {
    const signal = new AbortController().signal
    const listPayload = { items: [{ id: 9, status: 'published', lastEditedAfterPublishAt: '2026-11-28T10:00:00Z' }], hasMore: false }
    const detailPayload = { article: { id: 9, version: 4 } }
    const revisionsPayload = { revisions: [{ id: 1, revisionNumber: 1, changeType: 'submitted' }] }
    const eventsPayload = { events: [{ id: 2, action: 'approved', fromStatus: 'pending_review', toStatus: 'published' }] }
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(listPayload))
      .mockResolvedValueOnce(jsonResponse(listPayload))
      .mockResolvedValueOnce(jsonResponse(detailPayload))
      .mockResolvedValueOnce(jsonResponse(revisionsPayload))
      .mockResolvedValueOnce(jsonResponse(eventsPayload))
    vi.stubGlobal('fetch', fetch)

    await expect(
      listAdminArticles({ status: 'published', editedAfterPublish: true, limit: 20, offset: 0, signal }),
    ).resolves.toEqual(listPayload)
    expect(fetch.mock.calls[0]).toEqual([
      '/api/admin/articles?status=published&editedAfterPublish=true&limit=20&offset=0',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(listAdminArticles({ editedAfterPublish: false, signal })).resolves.toEqual(listPayload)
    expect(fetch.mock.calls[1]).toEqual([
      '/api/admin/articles?editedAfterPublish=false',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(getAdminArticle(9, signal)).resolves.toEqual(detailPayload)
    expect(fetch.mock.calls[2]).toEqual([
      '/api/admin/articles/9',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(listAdminArticleRevisions(9, signal)).resolves.toEqual(revisionsPayload)
    expect(fetch.mock.calls[3]).toEqual([
      '/api/admin/articles/9/revisions',
      expect.objectContaining({ credentials: 'include', signal }),
    ])

    await expect(listAdminArticleModerationEvents(9, signal)).resolves.toEqual(eventsPayload)
    expect(fetch.mock.calls[4]).toEqual([
      '/api/admin/articles/9/moderation-events',
      expect.objectContaining({ credentials: 'include', signal }),
    ])
  })
})

describe('articleApi CSRF mutations', () => {
  it('creates a draft without version using CSRF protection', async () => {
    const created = { article: { id: 11, status: 'draft', version: 1 } }
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'csrf-123' }))
      .mockResolvedValueOnce(jsonResponse(created, 201))
    vi.stubGlobal('fetch', fetch)

    const input = { title: 'Draft Title', language: 'en' }
    await expect(createDoctorArticleDraft(input)).resolves.toEqual(created)

    expect(fetch.mock.calls[0][0]).toBe('/api/auth/csrf')
    expect(fetch.mock.calls[1]).toEqual([
      '/api/doctors/me/articles',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        body: JSON.stringify(input),
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-CSRF-Token': 'csrf-123',
        }),
      }),
    ])
  })

  it('patches, submits, and withdraws doctor articles with exact version payloads and CSRF headers', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 't1' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 11, version: 2 } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 't2' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 11, status: 'pending_review', version: 3 } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 't3' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 11, status: 'draft', version: 4 } }))
    vi.stubGlobal('fetch', fetch)

    await updateDoctorArticle(11, { version: 1, title: 'Updated Title' })
    expect(fetch.mock.calls[1]).toEqual([
      '/api/doctors/me/articles/11',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ version: 1, title: 'Updated Title' }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 't1' }),
      }),
    ])

    await submitDoctorArticle(11, 2)
    expect(fetch.mock.calls[3]).toEqual([
      '/api/doctors/me/articles/11/submit',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ version: 2 }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 't2' }),
      }),
    ])

    await withdrawDoctorArticle(11, 3)
    expect(fetch.mock.calls[5]).toEqual([
      '/api/doctors/me/articles/11/withdraw',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ version: 3 }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 't3' }),
      }),
    ])
  })

  it('approves, rejects, and archives admin articles with exact payloads and CSRF headers', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'a1' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 15, status: 'published', version: 2 } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'a2' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 15, status: 'rejected', version: 2 } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'a3' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 15, status: 'archived', version: 3 } }))
    vi.stubGlobal('fetch', fetch)

    await approveAdminArticle(15, 1)
    expect(fetch.mock.calls[1]).toEqual([
      '/api/admin/articles/15/approve',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ version: 1 }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 'a1' }),
      }),
    ])

    await rejectAdminArticle(15, { version: 1, reason: 'Needs clinical citation' })
    expect(fetch.mock.calls[3]).toEqual([
      '/api/admin/articles/15/reject',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ version: 1, reason: 'Needs clinical citation' }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 'a2' }),
      }),
    ])

    await archiveAdminArticle(15, { version: 2, reason: 'Outdated guidance' })
    expect(fetch.mock.calls[5]).toEqual([
      '/api/admin/articles/15/archive',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ version: 2, reason: 'Outdated guidance' }),
        headers: expect.objectContaining({ 'X-CSRF-Token': 'a3' }),
      }),
    ])
  })

  it('does not mutate when CSRF token acquisition fails and preserves structured API errors', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'AUTHENTICATION_REQUIRED', message: 'Sign in required.' } }, 401))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'ok' }))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            error: {
              code: 'ARTICLE_CONFLICT',
              message: 'This article has changed or cannot undergo that action. Reload its latest status.',
              details: [{ field: 'version' }],
            },
          },
          409,
        ),
      )
    vi.stubGlobal('fetch', fetch)

    await expect(submitDoctorArticle(11, 1)).rejects.toMatchObject({
      code: 'AUTHENTICATION_REQUIRED',
      status: 401,
      message: 'Sign in required.',
    })
    expect(fetch).toHaveBeenCalledTimes(1)

    await expect(approveAdminArticle(11, 1)).rejects.toMatchObject({
      code: 'ARTICLE_CONFLICT',
      status: 409,
      details: [{ field: 'version' }],
    })
  })

  it('uploads doctor cover via FormData with CSRF and without JSON Content-Type, removes cover via DELETE, and builds cover URLs', async () => {
    expect(getDoctorArticleCoverUrl('42/extra')).toBe('/api/doctors/me/articles/42%2Fextra/cover')
    expect(getDoctorArticleCoverUrl(42, 3)).toBe('/api/doctors/me/articles/42/cover?v=3')

    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'cover.png', { type: 'image/png' })
    const fetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'cover-csrf-1' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 42, version: 2, hasCoverImage: true } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'cover-csrf-2' }))
      .mockResolvedValueOnce(jsonResponse({ article: { id: 42, version: 3, hasCoverImage: false } }))
      .mockResolvedValueOnce(jsonResponse({ csrfToken: 'cover-csrf-3' }))
      .mockResolvedValueOnce(
        jsonResponse({ error: { code: 'COVER_IMAGE_TOO_LARGE', message: 'Cover image must be 2 MiB or smaller.' } }, 413),
      )
    vi.stubGlobal('fetch', fetch)

    await expect(
      uploadDoctorArticleCover(42, { file, version: 1, coverImageAlt: '  Blood pressure cuff  ' }),
    ).resolves.toEqual({ article: { id: 42, version: 2, hasCoverImage: true } })

    const [uploadPath, uploadOptions] = fetch.mock.calls[1]
    expect(uploadPath).toBe('/api/doctors/me/articles/42/cover')
    expect(uploadOptions.method).toBe('POST')
    expect(uploadOptions.credentials).toBe('include')
    expect(uploadOptions.headers['X-CSRF-Token']).toBe('cover-csrf-1')
    expect(uploadOptions.headers['Content-Type']).toBeUndefined()
    expect(uploadOptions.body).toBeInstanceOf(FormData)
    expect(uploadOptions.body.get('cover')).toBe(file)
    expect(uploadOptions.body.get('version')).toBe('1')
    expect(uploadOptions.body.get('coverImageAlt')).toBe('Blood pressure cuff')

    await expect(removeDoctorArticleCover(42, 2)).resolves.toEqual({
      article: { id: 42, version: 3, hasCoverImage: false },
    })
    expect(fetch.mock.calls[3]).toEqual([
      '/api/doctors/me/articles/42/cover',
      expect.objectContaining({
        method: 'DELETE',
        credentials: 'include',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          'X-CSRF-Token': 'cover-csrf-2',
        }),
        body: JSON.stringify({ version: 2 }),
      }),
    ])

    await expect(uploadDoctorArticleCover(42, { file, version: 3 })).rejects.toMatchObject({
      code: 'COVER_IMAGE_TOO_LARGE',
      status: 413,
    })

    // Existing JSON request behavior remains intact (application/json for JSON bodies, omitted on GET).
    fetch.mockResolvedValueOnce(jsonResponse({ article: { id: 42, version: 4 } }))
    await expect(getDoctorArticle(42)).resolves.toEqual({ article: { id: 42, version: 4 } })
    expect(fetch.mock.calls[6][1].headers['Content-Type']).toBeUndefined()

    // Public and admin cover URL helpers.
    expect(getPublicArticleCoverUrl('15/bad')).toBe('/api/articles/15%2Fbad/cover')
    expect(getPublicArticleCoverUrl(15)).toBe('/api/articles/15/cover')
    expect(getAdminArticleCoverUrl(15)).toBe('/api/admin/articles/15/cover')
    expect(getAdminArticleCoverUrl(15, { revisionNumber: 3, ignored: 'x' })).toBe(
      '/api/admin/articles/15/cover?revisionNumber=3',
    )
  })
})
