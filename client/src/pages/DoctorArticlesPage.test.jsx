// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { DoctorArticlesPage } from './DoctorArticlesPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn(), getGoogleAuthConfig: vi.fn().mockResolvedValue({ enabled: false }) }))
const articleApiMock = vi.hoisted(() => ({ listDoctorArticles: vi.fn() }))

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

function makeArticle(overrides = {}) {
  return {
    id: 1,
    title: 'Managing Seasonal Allergies',
    status: 'draft',
    language: 'en',
    category: { id: 2, slug: 'allergy', nameEn: 'Allergy & Immunity', nameHi: 'एलर्जी' },
    version: 1,
    rejectionReason: null,
    lastEditedAfterPublishAt: null,
    submittedAt: null,
    publishedAt: null,
    archivedAt: null,
    updatedAt: '2026-11-28T10:00:00.000Z',
    ...overrides,
  }
}

async function renderPage({ user = { id: 10, fullName: 'Dr. Priya Nair', role: 'doctor', isEnabled: true } } = {}) {
  authState.value = {
    status: user ? 'authenticated' : 'anonymous',
    currentUser: user,
    logout: vi.fn(),
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={['/doctor/articles']}>
          <Routes>
            <Route path="/doctor/articles" element={<DoctorArticlesPage />} />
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

async function renderAppAt(path, user) {
  authState.value = {
    status: user ? 'authenticated' : 'anonymous',
    currentUser: user,
    logout: vi.fn(),
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={[path]}>
          <App />
        </MemoryRouter>
      </LanguageProvider>,
    )
    await Promise.resolve()
  })
  return { host, root }
}

beforeEach(() => {
  vi.clearAllMocks()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('DoctorArticlesPage', () => {
  it('shows loading state and then renders articles with badges, metadata, rejection feedback, and disabled editor actions', async () => {
    const deferred = createDeferred()
    articleApiMock.listDoctorArticles.mockReturnValueOnce(deferred.promise)

    const { host, root } = await renderPage()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading your health articles')
    expect(host.querySelector('a[href="/doctor/articles/new"]')).toBeNull()

    await act(async () => {
      deferred.resolve({
        items: [
          makeArticle({ id: 1, title: '', status: 'draft', language: 'en' }),
          makeArticle({
            id: 2,
            title: 'Diabetes Nutrition Guide',
            status: 'rejected',
            language: 'hi',
            rejectionReason: 'Please cite clinical guidelines.',
          }),
          makeArticle({ id: 3, title: 'Sleep Hygiene', status: 'pending_review', submittedAt: '2026-11-25T08:00:00.000Z' }),
          makeArticle({
            id: 4,
            title: 'Heart Care Basics',
            status: 'published',
            publishedAt: '2026-11-20T08:00:00.000Z',
            lastEditedAfterPublishAt: '2026-11-27T08:00:00.000Z',
          }),
          makeArticle({ id: 5, title: 'Archived Guide', status: 'archived', archivedAt: '2026-11-15T08:00:00.000Z' }),
        ],
        hasMore: false,
      })
      await Promise.resolve()
    })

    expect(articleApiMock.listDoctorArticles).toHaveBeenCalledWith(
      expect.objectContaining({ status: undefined, limit: 20, offset: 0, signal: expect.any(AbortSignal) }),
    )
    expect(host.textContent).toContain('Untitled draft')
    expect(host.textContent).toContain('Diabetes Nutrition Guide')
    expect(host.textContent).toContain('Hindi')
    expect(host.textContent).toContain('Allergy & Immunity')
    expect(host.textContent).toContain('Rejection feedback: Please cite clinical guidelines.')
    expect(host.textContent).toContain('Edited after publish')

    const newLink = host.querySelector('a[href="/doctor/articles/new"]')
    expect(newLink?.textContent).toBe('New article')

    const actionLinks = [...host.querySelectorAll('article a[href]')].map(link => ({
      href: link.getAttribute('href'),
      text: link.textContent,
    }))
    expect(actionLinks).toEqual([
      { href: '/doctor/articles/1', text: 'Continue writing' },
      { href: '/doctor/articles/2', text: 'Revise article' },
      { href: '/doctor/articles/3', text: 'View article' },
      { href: '/doctor/articles/4', text: 'Edit article' },
      { href: '/doctor/articles/5', text: 'View article' },
    ])

    await act(async () => root.unmount())
  })

  it('supports all status filters and resets pagination when changing filters', async () => {
    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1 })], hasMore: true })
      .mockResolvedValueOnce({ items: [makeArticle({ id: 2 })], hasMore: true })
      .mockResolvedValue({ items: [], hasMore: false })

    const { host, root } = await renderPage()
    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')
    expect(loadMoreBtn).toBeDefined()

    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })
    expect(articleApiMock.listDoctorArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: undefined, limit: 20, offset: 1 }),
    )

    for (const [label, expectedStatus] of [
      ['Draft', 'draft'],
      ['Pending review', 'pending_review'],
      ['Published', 'published'],
      ['Rejected', 'rejected'],
      ['Archived', 'archived'],
      ['All', undefined],
    ]) {
      const filterBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === label)
      await act(async () => {
        filterBtn.click()
        await Promise.resolve()
      })
      expect(articleApiMock.listDoctorArticles).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: expectedStatus, limit: 20, offset: 0 }),
      )
    }

    await act(async () => root.unmount())
  })

  it('protects against stale responses when switching filters quickly', async () => {
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    articleApiMock.listDoctorArticles
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    const { host, root } = await renderPage()
    const publishedFilter = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')

    await act(async () => {
      publishedFilter.click()
      await Promise.resolve()
    })

    await act(async () => {
      secondDeferred.resolve({
        items: [makeArticle({ id: 20, title: 'Fresh Published Article', status: 'published' })],
        hasMore: false,
      })
      await Promise.resolve()
    })

    await act(async () => {
      firstDeferred.resolve({
        items: [makeArticle({ id: 99, title: 'Stale All Article', status: 'draft' })],
        hasMore: false,
      })
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Fresh Published Article')
    expect(host.textContent).not.toContain('Stale All Article')
    await act(async () => root.unmount())
  })

  it('handles empty unfiltered and filtered states', async () => {
    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({ items: [], hasMore: false })
      .mockResolvedValueOnce({ items: [], hasMore: false })
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1, title: 'Restored Article' })], hasMore: false })

    const { host, root } = await renderPage()
    expect(host.textContent).toContain('No health articles yet')

    const draftBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Draft')
    await act(async () => {
      draftBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('No articles match this status')

    const showAllBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Show all articles')
    await act(async () => {
      showAllBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Restored Article')
    await act(async () => root.unmount())
  })

  it('handles network failures with retry and clears stale data on unapproved doctor eligibility errors', async () => {
    const unapprovedError = Object.assign(new Error('Only approved Doctors can manage articles.'), {
      status: 403,
      code: 'DOCTOR_NOT_APPROVED',
    })
    const networkError = new Error('Network error')

    articleApiMock.listDoctorArticles
      .mockRejectedValueOnce(networkError)
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1, title: 'Loaded After Retry' })], hasMore: true })
      .mockRejectedValueOnce(unapprovedError)

    const { host, root } = await renderPage()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Network error')
    expect(host.querySelector('a[href="/doctor/articles/new"]')).toBeNull()

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Loaded After Retry')

    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')
    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Loaded After Retry')
    expect(host.querySelector('a[href="/doctor/articles/new"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Verification approval required')
    expect(host.querySelector('a[href="/doctor/verification"]')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('enforces doctor-only route protection in App', async () => {
    articleApiMock.listDoctorArticles.mockResolvedValue({ items: [], hasMore: false })

    const anon = await renderAppAt('/doctor/articles', null)
    expect(anon.host.textContent).not.toContain('My Health Articles')
    await act(async () => anon.root.unmount())

    const patient = await renderAppAt('/doctor/articles', { id: 2, fullName: 'Patient User', role: 'patient' })
    expect(patient.host.textContent).not.toContain('My Health Articles')
    await act(async () => patient.root.unmount())

    const doctor = await renderAppAt('/doctor/articles', { id: 3, fullName: 'Dr. Asha', role: 'doctor' })
    expect(doctor.host.textContent).toContain('My Health Articles')
    expect(doctor.host.querySelector('a[href="/doctor/articles"]')).not.toBeNull()
    await act(async () => doctor.root.unmount())
  })

  it('tracks server offset independently of deduplicated items and deduplicates overlapping or duplicate-in-batch IDs', async () => {
    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({
        items: [
          makeArticle({ id: 1, title: 'Article One' }),
          makeArticle({ id: 1, title: 'Article One Duplicate In Batch' }),
          makeArticle({ id: 2, title: 'Article Two' }),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [
          makeArticle({ id: 2, title: 'Article Two Overlapping' }),
          makeArticle({ id: 3, title: 'Article Three' }),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [makeArticle({ id: 4, title: 'Article Four' })],
        hasMore: false,
      })

    const { host, root } = await renderPage()
    expect(host.querySelectorAll('article')).toHaveLength(2)

    const loadMoreBtn = () => [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    await act(async () => {
      loadMoreBtn().click()
      await Promise.resolve()
    })
    // First page returned 3 raw server items (only 2 unique displayed), so second request must use offset 3.
    expect(articleApiMock.listDoctorArticles).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ offset: 3, limit: 20 }),
    )
    expect(host.querySelectorAll('article')).toHaveLength(3)

    await act(async () => {
      loadMoreBtn().click()
      await Promise.resolve()
    })
    // Second page returned 2 raw server items (only 3 unique displayed total), so third request must use offset 5.
    expect(articleApiMock.listDoctorArticles).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ offset: 5, limit: 20 }),
    )
    expect(host.querySelectorAll('article')).toHaveLength(4)
    expect(loadMoreBtn()).toBeUndefined()

    await act(async () => root.unmount())
  })

  it('ignores stale load-more responses after switching filters', async () => {
    const loadMoreDeferred = createDeferred()
    const filterDeferred = createDeferred()

    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1, title: 'Initial Draft' })], hasMore: true })
      .mockReturnValueOnce(loadMoreDeferred.promise)
      .mockReturnValueOnce(filterDeferred.promise)

    const { host, root } = await renderPage()
    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })

    const publishedFilter = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedFilter.click()
      await Promise.resolve()
    })

    await act(async () => {
      filterDeferred.resolve({
        items: [makeArticle({ id: 50, title: 'Published Only', status: 'published' })],
        hasMore: false,
      })
      await Promise.resolve()
    })

    await act(async () => {
      loadMoreDeferred.resolve({
        items: [makeArticle({ id: 99, title: 'Stale Load More Item', status: 'draft' })],
        hasMore: true,
      })
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Published Only')
    expect(host.textContent).not.toContain('Stale Load More Item')
    await act(async () => root.unmount())
  })

  it('preserves existing items on load-more network failure and retries at the same offset', async () => {
    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1, title: 'Page One Item' })], hasMore: true })
      .mockRejectedValueOnce(new Error('Temporary network failure'))
      .mockResolvedValueOnce({ items: [makeArticle({ id: 2, title: 'Page Two Item' })], hasMore: false })

    const { host, root } = await renderPage()
    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Page One Item')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Temporary network failure')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })

    expect(articleApiMock.listDoctorArticles).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ offset: 1, limit: 20 }),
    )
    expect(host.textContent).toContain('Page One Item')
    expect(host.textContent).toContain('Page Two Item')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => root.unmount())
  })

  it.each([
    ['ACCOUNT_DISABLED', 403, 'This account is disabled.', 'Account disabled', null],
    ['AUTHENTICATION_REQUIRED', 401, 'Sign in required.', 'Sign in required', '/login'],
    ['ROLE_FORBIDDEN', 403, 'An enabled Doctor account is required.', 'Access restricted', null],
  ])('clears previously displayed articles on %s (%i) during load-more', async (code, status, message, heading, linkHref) => {
    const authError = Object.assign(new Error(message), { code, status })
    articleApiMock.listDoctorArticles
      .mockResolvedValueOnce({ items: [makeArticle({ id: 1, title: 'Sensitive Draft' })], hasMore: true })
      .mockRejectedValueOnce(authError)

    const { host, root } = await renderPage()
    expect(host.textContent).toContain('Sensitive Draft')

    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')
    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Sensitive Draft')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(heading)
    if (linkHref) {
      expect(host.querySelector(`a[href="${linkHref}"]`)).not.toBeNull()
    }
    await act(async () => root.unmount())
  })

  it('aborts in-flight requests on unmount', async () => {
    const deferred = createDeferred()
    let capturedSignal = null
    articleApiMock.listDoctorArticles.mockImplementationOnce(({ signal }) => {
      capturedSignal = signal
      return deferred.promise
    })

    const { root } = await renderPage()
    expect(capturedSignal).toBeInstanceOf(AbortSignal)
    expect(capturedSignal.aborted).toBe(false)

    await act(async () => root.unmount())
    expect(capturedSignal.aborted).toBe(true)
  })

  it('loads lazy DoctorArticlesPage through App for authenticated doctors and blocks unauthorized roles without API calls', async () => {
    articleApiMock.listDoctorArticles.mockResolvedValueOnce({ items: [], hasMore: false })

    const unauthorized = await renderAppAt('/doctor/articles', {
      id: 2,
      fullName: 'Patient User',
      role: 'patient',
      isEnabled: true,
    })
    expect(unauthorized.host.textContent).not.toContain('My Health Articles')
    expect(articleApiMock.listDoctorArticles).not.toHaveBeenCalled()
    await act(async () => unauthorized.root.unmount())

    const { host, root } = await renderAppAt('/doctor/articles', {
      id: 3,
      fullName: 'Dr. Asha Rao',
      role: 'doctor',
      isEnabled: true,
    })
    await vi.waitFor(() => {
      expect(host.textContent).toContain('My Health Articles')
    })
    expect(articleApiMock.listDoctorArticles).toHaveBeenCalledTimes(1)
    await act(async () => root.unmount())
  })
})
