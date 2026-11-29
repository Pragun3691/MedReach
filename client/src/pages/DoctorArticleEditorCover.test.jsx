// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { DoctorArticleEditorPage } from './DoctorArticleEditorPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listArticleCategories: vi.fn(),
  createDoctorArticleDraft: vi.fn(),
  getDoctorArticle: vi.fn(),
  updateDoctorArticle: vi.fn(),
  submitDoctorArticle: vi.fn(),
  withdrawDoctorArticle: vi.fn(),
  listDoctorArticles: vi.fn(),
  uploadDoctorArticleCover: vi.fn(),
  removeDoctorArticleCover: vi.fn(),
  getDoctorArticleCoverUrl: vi.fn((id, version) => (
    version ? `/api/doctors/me/articles/${id}/cover?v=${version}` : `/api/doctors/me/articles/${id}/cover`
  )),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMock)
vi.mock('../lib/articleApi.js', () => articleApiMock)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const CATEGORIES = [
  { id: 1, slug: 'nutrition-fitness', nameEn: 'Nutrition & Fitness', nameHi: 'पोषण और फिटनेस', displayOrder: 1 },
]

const VALID_BODY = 'Regular brisk walking and balanced meals support cardiovascular health over time.'

function makeArticle(overrides = {}) {
  return {
    id: 42,
    authorDoctorId: 10,
    category: CATEGORIES[0],
    language: 'en',
    title: 'Heart Healthy Habits',
    summary: 'Daily routines for cardiovascular wellness.',
    bodyMarkdown: VALID_BODY,
    hasCoverImage: false,
    coverImageMime: null,
    coverImageSizeBytes: null,
    coverImageAlt: null,
    status: 'draft',
    version: 1,
    rejectionReason: null,
    archiveReason: null,
    submittedAt: null,
    publishedAt: null,
    archivedAt: null,
    lastEditedAfterPublishAt: null,
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  }
}

function setFormValue(element, value) {
  const proto = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

function selectFile(input, file) {
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [file],
  })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function findButton(host, text) {
  return [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === text)
}

async function renderEditor(initialPath = '/doctor/articles/42') {
  authState.value = {
    status: 'authenticated',
    currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
    logout: vi.fn(),
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <Routes>
            <Route path="/doctor/articles" element={<div>Articles Dashboard</div>} />
            <Route path="/doctor/articles/new" element={<DoctorArticleEditorPage />} />
            <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            <Route path="/doctor/verification" element={<div>Verification Page</div>} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    )
    await Promise.resolve()
  })
  return { host, root }
}

let objectUrlCounter = 0
let createObjectUrlSpy
let revokeObjectUrlSpy

beforeEach(() => {
  vi.clearAllMocks()
  objectUrlCounter = 0
  createObjectUrlSpy = vi.fn(() => `blob:mock-cover-${++objectUrlCounter}`)
  revokeObjectUrlSpy = vi.fn()
  vi.stubGlobal('URL', {
    ...URL,
    createObjectURL: createObjectUrlSpy,
    revokeObjectURL: revokeObjectUrlSpy,
  })
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  articleApiMock.listArticleCategories.mockResolvedValue({ items: CATEGORIES })
  articleApiMock.listDoctorArticles.mockResolvedValue({ items: [], hasMore: false })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('DoctorArticleEditorPage cover image integration', () => {
  it('requires saving a draft first on /doctor/articles/new without auto-creating drafts', async () => {
    const { host, root } = await renderEditor('/doctor/articles/new')
    expect(host.textContent).toContain('Save this article as a draft first before uploading a cover image.')
    expect(host.querySelector('#article-cover-file')).toBeNull()
    expect(articleApiMock.createDoctorArticleDraft).not.toHaveBeenCalled()
    await act(async () => root.unmount())
  })

  it('validates file format/size, manages temporary object URLs, uploads, preserves unsaved text, and syncs version for subsequent saves', async () => {
    const initial = makeArticle({ id: 42, version: 1, hasCoverImage: false })
    const uploaded = makeArticle({
      id: 42,
      version: 2,
      hasCoverImage: true,
      coverImageMime: 'image/png',
      coverImageSizeBytes: 2048,
      coverImageAlt: 'Heart monitor',
    })
    const savedAfterCover = makeArticle({
      ...uploaded,
      version: 3,
      title: 'Unsaved Edited Title',
      coverImageAlt: 'Updated monitor alt',
    })

    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: initial })
    articleApiMock.uploadDoctorArticleCover.mockResolvedValueOnce({ article: uploaded })
    articleApiMock.updateDoctorArticle.mockResolvedValueOnce({ article: savedAfterCover })

    const { host, root } = await renderEditor('/doctor/articles/42')
    const fileInput = host.querySelector('#article-cover-file')

    // Reject invalid format.
    await act(async () => {
      selectFile(fileInput, new File(['<svg></svg>'], 'bad.svg', { type: 'image/svg+xml' }))
    })
    expect(host.textContent).toContain('Cover image must be a JPEG, PNG, or WebP file.')
    expect(createObjectUrlSpy).not.toHaveBeenCalled()

    // Reject oversized (> 2 MiB).
    await act(async () => {
      selectFile(fileInput, new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' }))
    })
    expect(host.textContent).toContain('Cover image must be 2 MiB or smaller.')

    // Select valid file, then select another file -> revokes first object URL.
    await act(async () => {
      selectFile(fileInput, new File([new Uint8Array([1, 2, 3])], 'first.png', { type: 'image/png' }))
    })
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-testid="selected-cover-preview"]')?.getAttribute('src')).toBe('blob:mock-cover-1')

    await act(async () => {
      selectFile(fileInput, new File([new Uint8Array([4, 5, 6])], 'second.png', { type: 'image/png' }))
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-cover-1')
    expect(host.querySelector('[data-testid="selected-cover-preview"]')?.getAttribute('src')).toBe('blob:mock-cover-2')

    // Cancel selection -> revokes second object URL.
    await act(async () => {
      findButton(host, 'Cancel selection').click()
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-cover-2')
    expect(host.querySelector('[data-testid="selected-cover-preview"]')).toBeNull()

    // Make unsaved text edit before uploading cover.
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Unsaved Edited Title')
      selectFile(fileInput, new File([new Uint8Array([7, 8, 9])], 'final.png', { type: 'image/png' }))
    })
    await act(async () => {
      setFormValue(host.querySelector('#article-cover-pending-alt'), 'Heart monitor')
    })

    await act(async () => {
      findButton(host, 'Upload cover').click()
      await Promise.resolve()
    })

    expect(articleApiMock.uploadDoctorArticleCover).toHaveBeenCalledWith(42, {
      file: expect.any(File),
      version: 1,
      coverImageAlt: 'Heart monitor',
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-cover-3')
    // Unsaved title edit is preserved, version is synced to 2, and saved cover preview uses v=2.
    expect(host.querySelector('#article-title')?.value).toBe('Unsaved Edited Title')
    expect(host.textContent).toContain('Version 2')
    expect(host.querySelector('[data-testid="saved-cover-preview"]')?.getAttribute('src')).toBe(
      '/api/doctors/me/articles/42/cover?v=2',
    )

    // Edit coverImageAlt and save text -> uses updated version 2!
    await act(async () => {
      setFormValue(host.querySelector('#article-cover-alt'), 'Updated monitor alt')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(articleApiMock.updateDoctorArticle).toHaveBeenCalledWith(42, {
      version: 2,
      title: 'Unsaved Edited Title',
      coverImageAlt: 'Updated monitor alt',
    })
    expect(host.textContent).toContain('Version 3')
    await act(async () => root.unmount())
  })

  it('replaces cover without reusing old alt text, confirms removal, and clears alt text', async () => {
    const initial = makeArticle({
      id: 42,
      version: 3,
      hasCoverImage: true,
      coverImageMime: 'image/png',
      coverImageSizeBytes: 1500,
      coverImageAlt: 'Old alt text',
    })
    const replaced = makeArticle({
      ...initial,
      version: 4,
      coverImageMime: 'image/webp',
      coverImageAlt: null,
    })
    const removed = makeArticle({
      ...replaced,
      version: 5,
      hasCoverImage: false,
      coverImageMime: null,
      coverImageSizeBytes: null,
      coverImageAlt: null,
    })

    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: initial })
    articleApiMock.uploadDoctorArticleCover.mockResolvedValueOnce({ article: replaced })
    articleApiMock.removeDoctorArticleCover.mockResolvedValueOnce({ article: removed })

    const { host, root } = await renderEditor('/doctor/articles/42')
    const fileInput = host.querySelector('#article-cover-file')

    await act(async () => {
      selectFile(fileInput, new File([new Uint8Array([1, 2])], 'replace.webp', { type: 'image/webp' }))
    })
    // Pending alt input starts blank instead of copying "Old alt text".
    expect(host.querySelector('#article-cover-pending-alt')?.value).toBe('')

    await act(async () => {
      findButton(host, 'Replace cover').click()
      await Promise.resolve()
    })
    expect(articleApiMock.uploadDoctorArticleCover).toHaveBeenCalledWith(42, {
      file: expect.any(File),
      version: 3,
      coverImageAlt: null,
    })
    expect(host.querySelector('[data-testid="saved-cover-preview"]')?.getAttribute('src')).toBe(
      '/api/doctors/me/articles/42/cover?v=4',
    )

    // Remove cover via confirmation dialog.
    await act(async () => {
      findButton(host, 'Remove cover').click()
    })
    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Remove cover image?')
    await act(async () => {
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Remove cover')
      confirmBtn.click()
      await Promise.resolve()
    })
    expect(articleApiMock.removeDoctorArticleCover).toHaveBeenCalledWith(42, 4)
    expect(host.querySelector('[data-testid="saved-cover-preview"]')).toBeNull()
    expect(host.textContent).toContain('No cover image attached.')
    await act(async () => root.unmount())
  })

  it('requires confirmation before published cover replacement/removal and renders pending/archived read-only previews', async () => {
    const published = makeArticle({
      id: 42,
      status: 'published',
      version: 6,
      hasCoverImage: true,
      coverImageMime: 'image/jpeg',
      coverImageSizeBytes: 2048,
      coverImageAlt: 'Published alt',
    })
    const publishedReplaced = makeArticle({
      ...published,
      version: 7,
      coverImageMime: 'image/png',
      coverImageAlt: 'New live alt',
    })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: published })
    articleApiMock.uploadDoctorArticleCover
      .mockRejectedValueOnce(Object.assign(new Error('Image invalid'), { status: 400, code: 'COVER_IMAGE_INVALID' }))
      .mockResolvedValueOnce({ article: publishedReplaced })

    const { host, root } = await renderEditor('/doctor/articles/42')
    expect(host.textContent).toContain('Cover changes on a published article become publicly visible immediately.')

    await act(async () => {
      selectFile(host.querySelector('#article-cover-file'), new File([new Uint8Array([1, 2])], 'live.png', { type: 'image/png' }))
    })
    await act(async () => {
      setFormValue(host.querySelector('#article-cover-pending-alt'), 'New live alt')
    })

    // 1. Cancelling confirmation preserves selected image and does not upload.
    await act(async () => {
      findButton(host, 'Replace cover').click()
    })
    expect(articleApiMock.uploadDoctorArticleCover).not.toHaveBeenCalled()
    let dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Update live cover image?')
    await act(async () => {
      const cancelBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Cancel')
      cancelBtn.click()
    })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(host.querySelector('[data-testid="selected-cover-preview"]')).not.toBeNull()
    expect(articleApiMock.uploadDoctorArticleCover).not.toHaveBeenCalled()

    // 2. Failed confirmed upload preserves selected image so the doctor can fix/retry.
    await act(async () => {
      findButton(host, 'Replace cover').click()
    })
    dialog = host.querySelector('[role="dialog"]')
    await act(async () => {
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Replace live cover')
      confirmBtn.click()
      await Promise.resolve()
    })
    expect(articleApiMock.uploadDoctorArticleCover).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('Uploaded file is not a valid JPEG, PNG, or WebP image.')
    expect(host.querySelector('[data-testid="selected-cover-preview"]')).not.toBeNull()

    // 3. Successful confirmed upload clears selection and revokes its object URL.
    await act(async () => {
      findButton(host, 'Replace cover').click()
    })
    dialog = host.querySelector('[role="dialog"]')
    await act(async () => {
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Replace live cover')
      confirmBtn.click()
      await Promise.resolve()
    })
    expect(articleApiMock.uploadDoctorArticleCover).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-testid="selected-cover-preview"]')).toBeNull()
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-cover-1')
    await act(async () => root.unmount())

    // Pending review & archived are strictly read-only.
    for (const roStatus of ['pending_review', 'archived']) {
      articleApiMock.getDoctorArticle.mockResolvedValueOnce({
        article: makeArticle({
          id: 50,
          status: roStatus,
          version: 8,
          hasCoverImage: true,
          coverImageAlt: 'Readonly alt',
        }),
      })
      const ro = await renderEditor('/doctor/articles/50')
      expect(ro.host.querySelector('[data-testid="saved-cover-preview"]')).not.toBeNull()
      expect(ro.host.querySelector('#article-cover-file')).toBeNull()
      expect(findButton(ro.host, 'Remove cover')).toBeUndefined()
      await act(async () => ro.root.unmount())
    }
  })

  it('prevents duplicate submissions, enforces mutual exclusion with text save, handles conflict/uncertain/storage/auth errors, and guards unmount', async () => {
    const initial = makeArticle({ id: 42, version: 2, hasCoverImage: false })
    const deferred = createDeferred()
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: initial })
    articleApiMock.uploadDoctorArticleCover.mockImplementationOnce(() => deferred.promise)

    const { host, root } = await renderEditor('/doctor/articles/42')
    await act(async () => {
      selectFile(host.querySelector('#article-cover-file'), new File([new Uint8Array([1, 2])], 'c.png', { type: 'image/png' }))
    })
    await act(async () => {
      findButton(host, 'Upload cover').click()
    })

    // Duplicate click and text save are blocked while upload is in flight.
    expect(findButton(host, 'Uploading…')?.disabled).toBe(true)
    expect(findButton(host, 'Save draft')?.disabled).toBe(true)
    expect(articleApiMock.uploadDoctorArticleCover).toHaveBeenCalledTimes(1)

    // Unmount during pending upload revokes temporary URL and ignores late resolution.
    await act(async () => {
      root.unmount()
    })
    expect(revokeObjectUrlSpy).toHaveBeenCalled()
    await act(async () => {
      deferred.resolve({ article: makeArticle({ id: 42, version: 3, hasCoverImage: true }) })
      await Promise.resolve()
    })

    // Storage unavailable (503), upload busy (503), and uncertain outcome (500) + reload recovery.
    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: initial })
      .mockResolvedValueOnce({ article: makeArticle({ id: 42, version: 3, hasCoverImage: true }) })
    articleApiMock.uploadDoctorArticleCover
      .mockRejectedValueOnce(Object.assign(new Error('Storage down'), { status: 503, code: 'COVER_STORAGE_UNAVAILABLE' }))
      .mockRejectedValueOnce(Object.assign(new Error('Busy'), { status: 503, code: 'COVER_UPLOAD_BUSY' }))
      .mockRejectedValueOnce(Object.assign(new Error('Uncertain'), { status: 500, code: 'COVER_UPLOAD_OUTCOME_UNCERTAIN' }))

    const errView = await renderEditor('/doctor/articles/42')
    await act(async () => {
      selectFile(errView.host.querySelector('#article-cover-file'), new File([new Uint8Array([1, 2])], 'c.png', { type: 'image/png' }))
    })
    await act(async () => {
      findButton(errView.host, 'Upload cover').click()
      await Promise.resolve()
    })
    expect(errView.host.textContent).toContain('Cover image storage is currently unavailable in this environment.')
    expect(findButton(errView.host, 'Upload cover')?.disabled).toBe(false)

    // COVER_UPLOAD_BUSY remains safely retryable without staleLock.
    await act(async () => {
      findButton(errView.host, 'Upload cover').click()
      await Promise.resolve()
    })
    expect(errView.host.textContent).toContain('Too many cover uploads are currently in progress.')
    expect(findButton(errView.host, 'Upload cover')?.disabled).toBe(false)
    expect(findButton(errView.host, 'Save draft')?.disabled).toBe(false)

    await act(async () => {
      findButton(errView.host, 'Upload cover').click()
      await Promise.resolve()
    })
    expect(errView.host.textContent).toContain('Unable to confirm whether the cover upload completed.')
    expect(findButton(errView.host, 'Save draft')?.disabled).toBe(true)
    expect(findButton(errView.host, 'Submit for review')?.disabled).toBe(true)
    expect(findButton(errView.host, 'Upload cover')?.disabled).toBe(true)
    await act(async () => {
      findButton(errView.host, 'Reload latest version').click()
      await Promise.resolve()
    })
    expect(errView.host.textContent).toContain('Version 3')
    await act(async () => errView.root.unmount())

    // Unexpected 502 triggers conservative reload-required staleLock and preserves unsaved text.
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: initial })
    articleApiMock.uploadDoctorArticleCover.mockRejectedValueOnce(Object.assign(new Error('Bad gateway'), { status: 502 }))
    const unexpected5xxView = await renderEditor('/doctor/articles/42')
    await act(async () => {
      setFormValue(unexpected5xxView.host.querySelector('#article-title'), 'Unsaved Before 502')
      selectFile(unexpected5xxView.host.querySelector('#article-cover-file'), new File([new Uint8Array([1, 2])], 'c.png', { type: 'image/png' }))
    })
    await act(async () => {
      findButton(unexpected5xxView.host, 'Upload cover').click()
      await Promise.resolve()
    })
    expect(unexpected5xxView.host.textContent).toContain('Unexpected server error while updating the cover image.')
    expect(unexpected5xxView.host.textContent).toContain('Warning: reloading will discard your unsaved local edits.')
    expect(unexpected5xxView.host.querySelector('#article-title')?.value).toBe('Unsaved Before 502')
    expect(findButton(unexpected5xxView.host, 'Save draft')?.disabled).toBe(true)
    expect(findButton(unexpected5xxView.host, 'Upload cover')?.disabled).toBe(true)
    await act(async () => unexpected5xxView.root.unmount())

    // Ambiguous removal outcome (COVER_REMOVAL_OUTCOME_UNCERTAIN) locks all mutations and warns about unsaved text before reload.
    const withCover = makeArticle({ id: 42, status: 'published', version: 4, hasCoverImage: true })
    const reloadedAfterUncertainRemove = makeArticle({ id: 42, status: 'published', version: 5, hasCoverImage: false, title: 'Authoritative Title' })
    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: withCover })
      .mockResolvedValueOnce({ article: reloadedAfterUncertainRemove })
    articleApiMock.removeDoctorArticleCover.mockRejectedValueOnce(
      Object.assign(new Error('Uncertain removal'), { status: 500, code: 'COVER_REMOVAL_OUTCOME_UNCERTAIN' }),
    )

    const removeErrView = await renderEditor('/doctor/articles/42')
    await act(async () => {
      setFormValue(removeErrView.host.querySelector('#article-title'), 'Unsaved Local Title')
      findButton(removeErrView.host, 'Remove cover').click()
    })
    const removeDialog = removeErrView.host.querySelector('[role="dialog"]')
    await act(async () => {
      const confirmBtn = [...removeDialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Remove cover')
      confirmBtn.click()
      await Promise.resolve()
    })
    expect(removeErrView.host.textContent).toContain('Unable to confirm whether the cover removal completed.')
    expect(removeErrView.host.textContent).toContain('Warning: reloading will discard your unsaved local edits.')
    expect(removeErrView.host.querySelector('#article-title')?.value).toBe('Unsaved Local Title')
    expect(findButton(removeErrView.host, 'Save published changes')?.disabled).toBe(true)
    expect(findButton(removeErrView.host, 'Withdraw & archive')?.disabled).toBe(true)
    expect(findButton(removeErrView.host, 'Remove cover')?.disabled).toBe(true)

    await act(async () => {
      findButton(removeErrView.host, 'Reload latest version').click()
      await Promise.resolve()
    })
    expect(removeErrView.host.textContent).toContain('Version 5')
    expect(removeErrView.host.querySelector('#article-title')?.value).toBe('Authoritative Title')
    await act(async () => removeErrView.root.unmount())

    // Authorization failure (403 DOCTOR_NOT_APPROVED) renders verification error view.
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: initial })
    articleApiMock.uploadDoctorArticleCover.mockRejectedValueOnce(
      Object.assign(new Error('Approval required'), { status: 403, code: 'DOCTOR_NOT_APPROVED' }),
    )
    const authView = await renderEditor('/doctor/articles/42')
    await act(async () => {
      selectFile(authView.host.querySelector('#article-cover-file'), new File([new Uint8Array([1, 2])], 'c.png', { type: 'image/png' }))
    })
    await act(async () => {
      findButton(authView.host, 'Upload cover').click()
      await Promise.resolve()
    })
    expect(authView.host.textContent).toContain('Verification approval required')
    await act(async () => authView.root.unmount())
  })
})
