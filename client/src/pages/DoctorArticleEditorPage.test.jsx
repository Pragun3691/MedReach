// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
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
  { id: 2, slug: 'heart-health', nameEn: 'Heart Health', nameHi: 'हृदय स्वास्थ्य', displayOrder: 2 },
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

function LocationProbe() {
  const location = useLocation()
  return (
    <>
      <div data-testid="location">{location.pathname}</div>
      <div data-testid="location-state">{JSON.stringify(location.state ?? null)}</div>
    </>
  )
}

function setFormValue(element, value) {
  const proto = element.tagName === 'SELECT'
    ? HTMLSelectElement.prototype
    : element.tagName === 'TEXTAREA'
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  setter?.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

async function renderEditor(initialPath = '/doctor/articles/new') {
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
          <LocationProbe />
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

function findButton(host, text) {
  return [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === text)
}

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  articleApiMock.listArticleCategories.mockResolvedValue({ items: CATEGORIES })
  articleApiMock.listDoctorArticles.mockResolvedValue({ items: [], hasMore: false })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('DoctorArticleEditorPage', () => {
  it('loads categories on new article route, creates incomplete draft without version, fetches fresh detail without private history state, and prevents duplicate drafts', async () => {
    const created = makeArticle({ id: 77, title: 'Early Draft', summary: '', bodyMarkdown: '', category: null, version: 1 })
    const updated = makeArticle({ id: 77, title: 'Early Draft Updated', summary: '', bodyMarkdown: '', category: null, version: 2 })
    articleApiMock.createDoctorArticleDraft.mockResolvedValueOnce({ article: created })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: created })
    articleApiMock.updateDoctorArticle.mockResolvedValueOnce({ article: updated })

    const { host, root } = await renderEditor('/doctor/articles/new')
    expect(host.querySelector('h1')?.textContent).toBe('New Health Article')
    expect(host.querySelector('#article-category')?.textContent).toContain('Nutrition & Fitness')

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Early Draft')
    })

    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)
    const createPayload = articleApiMock.createDoctorArticleDraft.mock.calls[0][0]
    expect(createPayload).not.toHaveProperty('version')
    expect(createPayload).toEqual({
      categoryId: null,
      language: 'en',
      title: 'Early Draft',
      summary: '',
      bodyMarkdown: '',
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/doctor/articles/77')
    expect(articleApiMock.getDoctorArticle).toHaveBeenCalledWith('77', expect.any(AbortSignal))
    expect(JSON.parse(host.querySelector('[data-testid="location-state"]')?.textContent)).toEqual({
      editorOutcome: 'draft_created',
    })

    // Saving without changes should not send an empty PATCH.
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(articleApiMock.updateDoctorArticle).not.toHaveBeenCalled()

    // Subsequent edit should PATCH existing draft using server-returned version, never creating another draft.
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Early Draft Updated')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)
    expect(articleApiMock.updateDoctorArticle).toHaveBeenCalledWith(77, {
      version: 1,
      title: 'Early Draft Updated',
    })
    expect(host.textContent).toContain('Version 2')
    await act(async () => root.unmount())
  })

  it('loads existing article, preserves markdown whitespace, updates version, and saves before submitting', async () => {
    const existing = makeArticle({ id: 42, version: 3, summary: '' })
    const saved = makeArticle({ id: 42, version: 4, title: 'Updated Heart Habits', bodyMarkdown: `  ${VALID_BODY}  ` })
    const submitted = makeArticle({ id: 42, version: 5, status: 'pending_review', title: 'Updated Heart Habits', bodyMarkdown: `  ${VALID_BODY}  ` })

    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: existing })
    articleApiMock.updateDoctorArticle.mockResolvedValueOnce({ article: saved })
    articleApiMock.submitDoctorArticle.mockResolvedValueOnce({ article: submitted })

    const { host, root } = await renderEditor('/doctor/articles/42')
    expect(host.querySelector('#article-title')?.value).toBe('Heart Healthy Habits')

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Updated Heart Habits')
      setFormValue(host.querySelector('#article-body'), `  ${VALID_BODY}  `)
    })

    await act(async () => {
      findButton(host, 'Submit for review').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.updateDoctorArticle).toHaveBeenCalledWith(42, {
      version: 3,
      title: 'Updated Heart Habits',
      bodyMarkdown: `  ${VALID_BODY}  `,
    })
    expect(articleApiMock.submitDoctorArticle).toHaveBeenCalledWith(42, 4)
    expect(host.textContent).toContain('Pending review')
    expect(host.textContent).toContain('Version 5')
    await act(async () => root.unmount())
  })

  it('prevents submission when saving fails, and preserves saved draft when submission fails after creation', async () => {
    articleApiMock.createDoctorArticleDraft.mockRejectedValueOnce(new Error('Network down'))

    const { host, root } = await renderEditor('/doctor/articles/new')
    await act(async () => {
      setFormValue(host.querySelector('#article-category'), '1')
      setFormValue(host.querySelector('#article-title'), 'Valid Article Title')
      setFormValue(host.querySelector('#article-body'), VALID_BODY)
    })

    await act(async () => {
      findButton(host, 'Submit for review').click()
      await Promise.resolve()
    })

    expect(articleApiMock.submitDoctorArticle).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Network down')

    // Now creation succeeds, but submit fails: draft must be preserved on /doctor/articles/88.
    const created = makeArticle({ id: 88, title: 'Valid Article Title', summary: '', version: 1 })
    articleApiMock.createDoctorArticleDraft.mockResolvedValueOnce({ article: created })
    articleApiMock.submitDoctorArticle.mockRejectedValueOnce(
      Object.assign(new Error('Submission timed out'), { status: 504 }),
    )
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: created })

    await act(async () => {
      findButton(host, 'Submit for review').click()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/doctor/articles/88')
    expect(JSON.parse(host.querySelector('[data-testid="location-state"]')?.textContent)).toEqual({
      editorOutcome: 'draft_saved_submit_failed',
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Your draft was saved, but submission could not be completed. Review your draft and submit again.',
    )
    await act(async () => root.unmount())
  })

  it('renders rejected feedback and allows editing and resubmission', async () => {
    const rejected = makeArticle({
      id: 12,
      status: 'rejected',
      version: 2,
      rejectionReason: 'Add clear dosage disclaimers.',
    })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: rejected })

    const { host, root } = await renderEditor('/doctor/articles/12')
    expect(host.textContent).toContain('Add clear dosage disclaimers.')
    expect(findButton(host, 'Resubmit for review')).toBeDefined()
    expect(host.querySelector('#article-title')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('locks pending_review articles as read-only and supports confirmed withdrawal to draft', async () => {
    const pending = makeArticle({ id: 13, status: 'pending_review', version: 4, submittedAt: '2026-11-28T09:00:00.000Z' })
    const withdrawn = makeArticle({ id: 13, status: 'draft', version: 5 })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: pending })
    articleApiMock.withdrawDoctorArticle.mockResolvedValueOnce({ article: withdrawn })

    const { host, root } = await renderEditor('/doctor/articles/13')
    expect(host.querySelector('#article-title')).toBeNull()
    expect(host.textContent).toContain('Editing locked during review')
    expect(host.querySelector('[data-testid="article-readonly-body"]')?.textContent).toContain(VALID_BODY)

    await act(async () => {
      findButton(host, 'Withdraw to draft').click()
    })
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Withdraw from review?')

    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent === 'Withdraw to draft')
      confirmBtn.click()
      await Promise.resolve()
    })

    expect(articleApiMock.withdrawDoctorArticle).toHaveBeenCalledWith(13, 4)
    expect(host.querySelector('#article-title')).not.toBeNull()
    expect(host.textContent).toContain('Version 5')
    await act(async () => root.unmount())
  })

  it('shows immediate-live warning on published articles and confirms permanent archival on withdraw', async () => {
    const published = makeArticle({ id: 14, status: 'published', version: 6 })
    const archived = makeArticle({ id: 14, status: 'archived', version: 7, archivedAt: '2026-11-28T11:00:00.000Z' })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: published })
    articleApiMock.withdrawDoctorArticle.mockResolvedValueOnce({ article: archived })

    const { host, root } = await renderEditor('/doctor/articles/14')
    expect(host.textContent.toLowerCase()).toContain('saved changes become publicly visible immediately without another approval')

    await act(async () => {
      findButton(host, 'Withdraw & archive').click()
    })
    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('permanently archives it')

    await act(async () => {
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent === 'Withdraw and archive')
      confirmBtn.click()
      await Promise.resolve()
    })

    expect(articleApiMock.withdrawDoctorArticle).toHaveBeenCalledWith(14, 6)
    expect(host.textContent).toContain('Archived article (read-only)')
    expect(host.querySelector('#article-title')).toBeNull()
    await act(async () => root.unmount())
  })

  it('renders archived articles as strictly read-only with archive reason and no mutation controls', async () => {
    const archived = makeArticle({
      id: 15,
      status: 'archived',
      version: 8,
      archiveReason: 'Superseded by updated guidelines.',
      archivedAt: '2026-11-27T12:00:00.000Z',
    })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: archived })

    const { host, root } = await renderEditor('/doctor/articles/15')
    expect(host.textContent).toContain('Superseded by updated guidelines.')
    expect(host.querySelector('#article-title')).toBeNull()
    expect(findButton(host, 'Save draft')).toBeUndefined()
    expect(findButton(host, 'Submit for review')).toBeUndefined()
    expect(findButton(host, 'Withdraw to draft')).toBeUndefined()
    await act(async () => root.unmount())
  })

  it('enforces Unicode codepoint validation boundaries, optional summary, and safe Markdown preview', async () => {
    const { host, root } = await renderEditor('/doctor/articles/new')

    // 4 supplementary emoji codepoints = 8 UTF-16 code units, but only 4 Unicode code points (< 5 min).
    const fourEmoji = '🩺🩺🩺🩺'
    // 49 non-whitespace emoji codepoints (< 50 min).
    const shortBody = '🩺'.repeat(49)

    await act(async () => {
      setFormValue(host.querySelector('#article-category'), '1')
      setFormValue(host.querySelector('#article-title'), fourEmoji)
      setFormValue(host.querySelector('#article-body'), shortBody)
    })

    await act(async () => {
      findButton(host, 'Submit for review').click()
    })

    expect(articleApiMock.createDoctorArticleDraft).not.toHaveBeenCalled()
    expect(host.querySelector('#article-title-error')?.textContent).toContain('at least 5 characters')
    expect(host.querySelector('#article-body-error')?.textContent).toContain('at least 50 characters after trimming leading and trailing whitespace')

    // Safe Markdown preview blocks script/unsafe links.
    await act(async () => {
      setFormValue(
        host.querySelector('#article-body'),
        '<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n' + '🩺'.repeat(50),
      )
    })

    const preview = host.querySelector('[data-testid="article-preview"]')
    expect(preview.querySelector('script')).toBeNull()
    expect(preview.querySelectorAll('a')).toHaveLength(0)

    // Summary remains optional when submitting valid 5-codepoint title & 50-codepoint body.
    const created = makeArticle({ id: 90, title: '🩺🩺🩺🩺🩺', summary: '', bodyMarkdown: '🩺'.repeat(50), version: 1 })
    const submitted = makeArticle({ id: 90, status: 'pending_review', title: '🩺🩺🩺🩺🩺', summary: '', bodyMarkdown: '🩺'.repeat(50), version: 2 })
    articleApiMock.createDoctorArticleDraft.mockResolvedValueOnce({ article: created })
    articleApiMock.submitDoctorArticle.mockResolvedValueOnce({ article: submitted })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: submitted })

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), '🩺🩺🩺🩺🩺')
    })
    await act(async () => {
      findButton(host, 'Submit for review').click()
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(articleApiMock.submitDoctorArticle).toHaveBeenCalledWith(90, 1)
    await act(async () => root.unmount())
  })

  it('handles ARTICLE_CONFLICT with unsaved-change warning and explicit reload latest version', async () => {
    const initial = makeArticle({ id: 55, version: 2, title: 'Initial Title' })
    const latest = makeArticle({ id: 55, version: 3, title: 'Latest Server Title' })
    const conflictErr = Object.assign(
      new Error('This article has changed or cannot undergo that action. Reload its latest status.'),
      { status: 409, code: 'ARTICLE_CONFLICT' },
    )

    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: initial })
      .mockResolvedValueOnce({ article: latest })
    articleApiMock.updateDoctorArticle.mockRejectedValueOnce(conflictErr)

    const { host, root } = await renderEditor('/doctor/articles/55')

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Local Conflicting Title')
    })

    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })

    expect(host.querySelector('[role="alert"]')?.textContent).toContain('reloading will discard your unsaved local edits')
    const reloadBtn = findButton(host, 'Reload latest version')
    expect(reloadBtn).toBeDefined()

    await act(async () => {
      reloadBtn.click()
      await Promise.resolve()
    })

    expect(host.querySelector('#article-title')?.value).toBe('Latest Server Title')
    expect(host.textContent).toContain('Version 3')
    await act(async () => root.unmount())
  })

  it('warns before leaving with unsaved changes and clears private content on authorization failure', async () => {
    const existing = makeArticle({ id: 60, title: 'Private Draft Title', version: 1 })
    const forbiddenErr = Object.assign(new Error('Only approved Doctors can manage articles.'), {
      status: 403,
      code: 'DOCTOR_NOT_APPROVED',
    })

    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: existing })
    articleApiMock.updateDoctorArticle.mockRejectedValueOnce(forbiddenErr)

    const { host, root } = await renderEditor('/doctor/articles/60')

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Modified Private Title')
    })

    await act(async () => {
      const backLink = [...host.querySelectorAll('a[href="/doctor/articles"]')].find(
        link => link.textContent.includes('Back to My Health Articles'),
      )
      backLink.click()
    })
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Discard unsaved changes?')

    await act(async () => {
      findButton(host, 'Keep editing').click()
    })
    expect(host.querySelector('[role="dialog"]')).toBeNull()

    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Modified Private Title')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verification approval required')
    expect(host.querySelector('a[href="/doctor/verification"]')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('ignores stale reads when changing article IDs and protects editor routes in App', async () => {
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    articleApiMock.getDoctorArticle
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const { Link: RouterLink } = await import('react-router-dom')
    function SwitchLink() {
      return <RouterLink to="/doctor/articles/102">Switch to 102</RouterLink>
    }

    const switchHost = document.createElement('div')
    document.body.append(switchHost)
    const switchRoot = createRoot(switchHost)

    await act(async () => {
      switchRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/101']}>
            <Routes>
              <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            </Routes>
            <SwitchLink />
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      switchHost.querySelector('a[href="/doctor/articles/102"]').click()
      await Promise.resolve()
    })

    await act(async () => {
      secondDeferred.resolve({ article: makeArticle({ id: 102, title: 'Article 102 Fresh' }) })
      await Promise.resolve()
    })

    await act(async () => {
      firstDeferred.resolve({ article: makeArticle({ id: 101, title: 'Article 101 Stale' }) })
      await Promise.resolve()
    })

    expect(switchHost.textContent).toContain('Article 102 Fresh')
    expect(switchHost.textContent).not.toContain('Article 101 Stale')
    await act(async () => switchRoot.unmount())

    // Protected route check in App: patient cannot access /doctor/articles/new
    articleApiMock.listDoctorArticles.mockClear()
    articleApiMock.listArticleCategories.mockClear()
    articleApiMock.getDoctorArticle.mockClear()
    authState.value = {
      status: 'authenticated',
      currentUser: { id: 2, fullName: 'Patient User', role: 'patient', isEnabled: true },
      logout: vi.fn(),
    }
    const appHost = document.createElement('div')
    document.body.append(appHost)
    const appRoot = createRoot(appHost)
    await act(async () => {
      appRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/new']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })
    expect(appHost.textContent).not.toContain('New Health Article')
    expect(articleApiMock.listDoctorArticles).not.toHaveBeenCalled()
    expect(articleApiMock.listArticleCategories).not.toHaveBeenCalled()
    expect(articleApiMock.getDoctorArticle).not.toHaveBeenCalled()
    await act(async () => appRoot.unmount())
  })

  it('verifies eligibility on /doctor/articles/new for unapproved doctor, network failure retry, and new-mode mutation auth failure', async () => {
    const unapprovedErr = Object.assign(new Error('Only approved Doctors can manage articles.'), {
      status: 403,
      code: 'DOCTOR_NOT_APPROVED',
    })
    articleApiMock.listDoctorArticles.mockRejectedValueOnce(unapprovedErr)

    const unapproved = await renderEditor('/doctor/articles/new')
    expect(unapproved.host.querySelector('#article-title')).toBeNull()
    expect(unapproved.host.querySelector('[role="alert"]')?.textContent).toContain('Verification approval required')
    expect(unapproved.host.querySelector('a[href="/doctor/verification"]')).not.toBeNull()
    await act(async () => unapproved.root.unmount())

    // Initial network failure hides form, then retry establishes eligibility.
    articleApiMock.listDoctorArticles
      .mockRejectedValueOnce(new Error('Eligibility check failed'))
      .mockResolvedValueOnce({ items: [], hasMore: false })

    const retryRun = await renderEditor('/doctor/articles/new')
    expect(retryRun.host.querySelector('#article-title')).toBeNull()
    expect(retryRun.host.querySelector('[role="alert"]')?.textContent).toContain('Eligibility check failed')

    await act(async () => {
      findButton(retryRun.host, 'Try again').click()
      await Promise.resolve()
    })
    expect(retryRun.host.querySelector('#article-title')).not.toBeNull()

    // New-mode mutation authorization failure clears private form content and hides form.
    articleApiMock.createDoctorArticleDraft.mockRejectedValueOnce(unapprovedErr)
    await act(async () => {
      setFormValue(retryRun.host.querySelector('#article-title'), 'Secret New Title')
    })
    await act(async () => {
      findButton(retryRun.host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(retryRun.host.querySelector('#article-title')).toBeNull()
    expect(retryRun.host.textContent).not.toContain('Secret New Title')
    expect(retryRun.host.querySelector('[role="alert"]')?.textContent).toContain('Verification approval required')
    await act(async () => retryRun.root.unmount())
  })

  it('retries fetching existing article ID when detail load fails after creation without creating a duplicate draft', async () => {
    const created = makeArticle({ id: 91, title: 'Created Draft', summary: '', bodyMarkdown: '', category: null, version: 1 })
    articleApiMock.createDoctorArticleDraft.mockResolvedValueOnce({ article: created })
    articleApiMock.getDoctorArticle
      .mockRejectedValueOnce(new Error('Detail fetch failed'))
      .mockResolvedValueOnce({ article: created })

    const { host, root } = await renderEditor('/doctor/articles/new')
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Created Draft')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/doctor/articles/91')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Detail fetch failed')

    await act(async () => {
      findButton(host, 'Try again').click()
      await Promise.resolve()
    })
    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)
    expect(host.querySelector('#article-title')?.value).toBe('Created Draft')
    await act(async () => root.unmount())
  })

  it('prevents rapid duplicate Save and Submit clicks while a mutation is pending', async () => {
    const saveDeferred = createDeferred()
    articleApiMock.createDoctorArticleDraft.mockReturnValue(saveDeferred.promise)

    const { host, root } = await renderEditor('/doctor/articles/new')
    await act(async () => {
      setFormValue(host.querySelector('#article-category'), '1')
      setFormValue(host.querySelector('#article-title'), 'Valid Title')
      setFormValue(host.querySelector('#article-body'), VALID_BODY)
    })

    await act(async () => {
      const saveBtn = findButton(host, 'Save draft')
      const submitBtn = findButton(host, 'Submit for review')
      saveBtn.click()
      saveBtn.click()
      submitBtn.click()
    })

    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)
    expect(articleApiMock.submitDoctorArticle).not.toHaveBeenCalled()

    await act(async () => {
      saveDeferred.reject(Object.assign(new Error('Aborted'), { status: 400 }))
      await Promise.resolve()
    })
    await act(async () => root.unmount())
  })

  it('ignores stale creation/save-before-submit responses after navigating away or unmounting', async () => {
    const createDeferredObj = createDeferred()
    articleApiMock.createDoctorArticleDraft.mockReturnValueOnce(createDeferredObj.promise)

    const { host, root } = await renderEditor('/doctor/articles/new')
    await act(async () => {
      setFormValue(host.querySelector('#article-category'), '1')
      setFormValue(host.querySelector('#article-title'), 'Valid Title')
      setFormValue(host.querySelector('#article-body'), VALID_BODY)
    })

    await act(async () => {
      findButton(host, 'Submit for review').click()
    })
    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)

    // Unmount while save-before-submit is in-flight; resolving create must not call submitDoctorArticle.
    await act(async () => root.unmount())
    await act(async () => {
      createDeferredObj.resolve({ article: makeArticle({ id: 95, version: 1 }) })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(articleApiMock.submitDoctorArticle).not.toHaveBeenCalled()
  })

  it('ignores stale mutation responses after switching article IDs', async () => {
    const patchDeferred = createDeferred()
    const article101 = makeArticle({ id: 101, title: 'Article 101', version: 1 })
    const article102 = makeArticle({ id: 102, title: 'Article 102', version: 1 })

    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: article101 })
      .mockResolvedValueOnce({ article: article102 })
    articleApiMock.updateDoctorArticle.mockReturnValueOnce(patchDeferred.promise)

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const { Link: RouterLink } = await import('react-router-dom')
    const switchHost = document.createElement('div')
    document.body.append(switchHost)
    const switchRoot = createRoot(switchHost)

    await act(async () => {
      switchRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/101']}>
            <Routes>
              <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            </Routes>
            <RouterLink to="/doctor/articles/102">Switch to 102</RouterLink>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      setFormValue(switchHost.querySelector('#article-title'), 'Edited 101')
    })
    await act(async () => {
      findButton(switchHost, 'Save draft').click()
    })

    await act(async () => {
      switchHost.querySelector('a[href="/doctor/articles/102"]').click()
      await Promise.resolve()
    })
    expect(switchHost.querySelector('#article-title')?.value).toBe('Article 102')

    await act(async () => {
      patchDeferred.resolve({ article: makeArticle({ id: 101, title: 'Edited 101', version: 2 }) })
      await Promise.resolve()
    })
    expect(switchHost.querySelector('#article-title')?.value).toBe('Article 102')
    await act(async () => switchRoot.unmount())
  })

  it('closes withdrawal dialog on ARTICLE_CONFLICT so Reload latest version is accessible', async () => {
    const pending = makeArticle({ id: 33, status: 'pending_review', version: 2 })
    const latest = makeArticle({ id: 33, status: 'published', version: 3, title: 'Now Published' })
    const conflictErr = Object.assign(
      new Error('This article has changed or cannot undergo that action.'),
      { status: 409, code: 'ARTICLE_CONFLICT' },
    )

    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: pending })
      .mockResolvedValueOnce({ article: latest })
    articleApiMock.withdrawDoctorArticle.mockRejectedValueOnce(conflictErr)

    const { host, root } = await renderEditor('/doctor/articles/33')
    await act(async () => {
      findButton(host, 'Withdraw to draft').click()
    })

    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent === 'Withdraw to draft')
      confirmBtn.click()
      await Promise.resolve()
    })

    expect(host.querySelector('[role="dialog"]')).toBeNull()
    const reloadBtn = findButton(host, 'Reload latest version')
    expect(reloadBtn).toBeDefined()

    await act(async () => {
      reloadBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Now Published')
    await act(async () => root.unmount())
  })

  it('shows uncertain network failure warnings for create and submit without auto-retrying', async () => {
    articleApiMock.createDoctorArticleDraft.mockRejectedValueOnce(new Error('Connection reset'))

    const { host, root } = await renderEditor('/doctor/articles/new')
    await act(async () => {
      setFormValue(host.querySelector('#article-category'), '1')
      setFormValue(host.querySelector('#article-title'), 'Valid Title')
      setFormValue(host.querySelector('#article-body'), VALID_BODY)
    })

    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })

    expect(articleApiMock.createDoctorArticleDraft).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Your draft may have been created on the server')

    // Uncertain submit failure on existing draft
    const existing = makeArticle({ id: 96, title: 'Valid Title', summary: '', version: 1 })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: existing })
    articleApiMock.submitDoctorArticle.mockRejectedValueOnce(new Error('Gateway timeout'))

    const existingView = await renderEditor('/doctor/articles/96')
    await act(async () => {
      findButton(existingView.host, 'Submit for review').click()
      await Promise.resolve()
    })

    expect(articleApiMock.submitDoctorArticle).toHaveBeenCalledTimes(1)
    expect(existingView.host.querySelector('[role="alert"]')?.textContent).toContain('Your submission may have succeeded on the server')
    await act(async () => existingView.root.unmount())
    await act(async () => root.unmount())
  })

  it.each([
    [401, 'AUTHENTICATION_REQUIRED', 'Sign in required.', 'Sign in required'],
    [403, 'ACCOUNT_DISABLED', 'This account is disabled.', 'Account disabled'],
    [404, 'ARTICLE_NOT_FOUND', 'Article not found.', 'Article not found'],
  ])('clears private article content on HTTP %i (%s)', async (status, code, message, heading) => {
    const existing = makeArticle({ id: 62, title: 'Sensitive Body Title', version: 1 })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({ article: existing })
    articleApiMock.updateDoctorArticle.mockRejectedValueOnce(Object.assign(new Error(message), { status, code }))

    const { host, root } = await renderEditor('/doctor/articles/62')
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Modified Sensitive Title')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Modified Sensitive Title')
    expect(host.querySelector('#article-title')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(heading)
    await act(async () => root.unmount())
  })

  it('handles category loading failure and retries successfully', async () => {
    articleApiMock.listArticleCategories
      .mockRejectedValueOnce(new Error('Category service unavailable'))
      .mockResolvedValueOnce({ items: CATEGORIES })

    const { host, root } = await renderEditor('/doctor/articles/new')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Category service unavailable')

    await act(async () => {
      findButton(host, 'Retry categories').click()
      await Promise.resolve()
    })

    expect(host.querySelector('#article-category')?.textContent).toContain('Nutrition & Fitness')
    await act(async () => root.unmount())
  })

  it('does not submit after switching article IDs during save-before-submit and keeps new editor usable', async () => {
    const patch101Deferred = createDeferred()
    const article101 = makeArticle({ id: 101, title: 'Article 101', version: 1 })
    const article102 = makeArticle({ id: 102, title: 'Article 102', version: 1 })
    const article102Saved = makeArticle({ id: 102, title: 'Article 102 Saved', version: 2 })

    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: article101 })
      .mockResolvedValueOnce({ article: article102 })
    articleApiMock.updateDoctorArticle
      .mockReturnValueOnce(patch101Deferred.promise)
      .mockResolvedValueOnce({ article: article102Saved })

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const { Link: RouterLink } = await import('react-router-dom')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/101']}>
            <Routes>
              <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            </Routes>
            <RouterLink to="/doctor/articles/102">Go 102</RouterLink>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Edited 101 For Submit')
    })
    await act(async () => {
      findButton(host, 'Submit for review').click()
    })

    // Switch to 102 while 101's save-before-submit PATCH is still pending.
    await act(async () => {
      host.querySelector('a[href="/doctor/articles/102"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('#article-title')?.value).toBe('Article 102')

    // Resolving 101's PATCH must NOT trigger submitDoctorArticle.
    await act(async () => {
      patch101Deferred.resolve({ article: makeArticle({ id: 101, title: 'Edited 101 For Submit', version: 2 }) })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(articleApiMock.submitDoctorArticle).not.toHaveBeenCalled()

    // 102 remains usable and can save its own edits.
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Article 102 Saved')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(articleApiMock.updateDoctorArticle).toHaveBeenLastCalledWith(102, {
      version: 1,
      title: 'Article 102 Saved',
    })
    expect(host.textContent).toContain('Version 2')
    await act(async () => root.unmount())
  })

  it('isolates A -> B -> A navigation sessions with an outstanding mutation on first A', async () => {
    const staleADeferred = createDeferred()
    const articleA1 = makeArticle({ id: 201, title: 'Article A Initial', version: 1 })
    const articleB = makeArticle({ id: 202, title: 'Article B', version: 1 })
    const articleA2 = makeArticle({ id: 201, title: 'Article A Fresh Reload', version: 3 })
    const articleA2Saved = makeArticle({ id: 201, title: 'Article A New Edit', version: 4 })

    articleApiMock.getDoctorArticle
      .mockResolvedValueOnce({ article: articleA1 })
      .mockResolvedValueOnce({ article: articleB })
      .mockResolvedValueOnce({ article: articleA2 })
    articleApiMock.updateDoctorArticle
      .mockReturnValueOnce(staleADeferred.promise)
      .mockResolvedValueOnce({ article: articleA2Saved })

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const { Link: RouterLink } = await import('react-router-dom')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/201']}>
            <Routes>
              <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            </Routes>
            <RouterLink to="/doctor/articles/202">Go B</RouterLink>
            <RouterLink to="/doctor/articles/201">Return A</RouterLink>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    // Start mutation on first A session.
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Stale A Edit')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
    })

    // Navigate A -> B -> A while first A mutation is still pending.
    await act(async () => {
      host.querySelector('a[href="/doctor/articles/202"]').click()
      await Promise.resolve()
    })
    await act(async () => {
      host.querySelector('a[href="/doctor/articles/201"]').click()
      await Promise.resolve()
    })

    expect(host.querySelector('#article-title')?.value).toBe('Article A Fresh Reload')
    expect(host.textContent).toContain('Version 3')

    // Resolving first A's stale mutation must not overwrite the newly mounted A session.
    await act(async () => {
      staleADeferred.resolve({ article: makeArticle({ id: 201, title: 'Stale A Edit', version: 2 }) })
      await Promise.resolve()
    })
    expect(host.querySelector('#article-title')?.value).toBe('Article A Fresh Reload')
    expect(host.textContent).toContain('Version 3')

    // Newly mounted A session can still save its own edits.
    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Article A New Edit')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
      await Promise.resolve()
    })
    expect(articleApiMock.updateDoctorArticle).toHaveBeenLastCalledWith(201, {
      version: 3,
      title: 'Article A New Edit',
    })
    expect(host.textContent).toContain('Version 4')
    await act(async () => root.unmount())
  })

  it('does not redirect back to created article after navigating away during pending creation', async () => {
    const createDeferredObj = createDeferred()
    articleApiMock.createDoctorArticleDraft.mockReturnValueOnce(createDeferredObj.promise)

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const { Link: RouterLink } = await import('react-router-dom')
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/new']}>
            <LocationProbe />
            <Routes>
              <Route path="/doctor/articles" element={<div>Articles Dashboard</div>} />
              <Route path="/doctor/articles/new" element={<DoctorArticleEditorPage />} />
              <Route path="/doctor/articles/:id" element={<DoctorArticleEditorPage />} />
            </Routes>
            <RouterLink to="/doctor/articles">Leave to Dashboard</RouterLink>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      setFormValue(host.querySelector('#article-title'), 'Pending Create')
    })
    await act(async () => {
      findButton(host, 'Save draft').click()
    })

    await act(async () => {
      host.querySelector('a[href="/doctor/articles"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/doctor/articles')

    await act(async () => {
      createDeferredObj.resolve({ article: makeArticle({ id: 303, title: 'Pending Create', version: 1 }) })
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/doctor/articles')
    await act(async () => root.unmount())
  })

  it('loads lazy DoctorArticleEditorPage through App for direct /doctor/articles/new and /doctor/articles/:id routes', async () => {
    articleApiMock.listArticleCategories.mockResolvedValue({ items: CATEGORIES })
    articleApiMock.listDoctorArticles.mockResolvedValueOnce({ items: [], hasMore: false })
    articleApiMock.getDoctorArticle.mockResolvedValueOnce({
      article: makeArticle({ id: 77, title: 'Direct Lazy Edit', status: 'draft', version: 1 }),
    })

    authState.value = {
      status: 'authenticated',
      currentUser: { id: 3, fullName: 'Dr. Asha Rao', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }

    const newHost = document.createElement('div')
    document.body.append(newHost)
    const newRoot = createRoot(newHost)
    await act(async () => {
      newRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/new']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    await vi.waitFor(() => {
      expect(newHost.querySelector('#article-title')).not.toBeNull()
      expect(newHost.querySelector('#article-category')?.textContent).toContain('Heart Health')
    })
    expect(newHost.textContent).toContain('New Health Article')
    expect(newHost.querySelector('#article-category')?.textContent).toContain('Nutrition & Fitness')
    expect(newHost.querySelector('#article-summary')).not.toBeNull()
    expect(newHost.querySelector('#article-body')).not.toBeNull()
    expect(findButton(newHost, 'Save draft')).toBeDefined()
    await act(async () => newRoot.unmount())

    const editHost = document.createElement('div')
    document.body.append(editHost)
    const editRoot = createRoot(editHost)
    await act(async () => {
      editRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/doctor/articles/77']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    await vi.waitFor(() => {
      expect(editHost.querySelector('#article-title')?.value).toBe('Direct Lazy Edit')
    })
    expect(editHost.querySelector('#article-category')?.textContent).toContain('Heart Health')
    await act(async () => editRoot.unmount())
  })
})
