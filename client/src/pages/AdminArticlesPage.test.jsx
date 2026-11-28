// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { AdminArticlesPage } from './AdminArticlesPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listAdminArticles: vi.fn(),
  getAdminArticle: vi.fn(),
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

function makeAdminArticle(overrides = {}) {
  return {
    id: 1,
    authorDoctorId: 10,
    author: {
      id: 10,
      fullName: 'Dr. Priya Nair',
      qualification: 'MBBS, MD',
      isEnabled: true,
      verificationStatus: 'approved',
    },
    category: { id: 2, slug: 'heart-care', nameEn: 'Heart Care', nameHi: 'हृदय देखभाल' },
    language: 'en',
    title: 'Managing Blood Pressure',
    summary: 'Evidence-based daily habits for hypertension.',
    bodyMarkdown: '## Overview\n\nWalk daily and limit sodium.',
    status: 'pending_review',
    version: 2,
    publishedRevisionNumber: null,
    rejectionReason: null,
    archiveReason: null,
    submittedAt: '2026-11-28T09:00:00.000Z',
    reviewedByUserId: null,
    reviewedAt: null,
    publishedAt: null,
    lastEditedAfterPublishAt: null,
    archivedByUserId: null,
    archivedAt: null,
    createdAt: '2026-11-27T09:00:00.000Z',
    updatedAt: '2026-11-28T09:00:00.000Z',
    ...overrides,
  }
}

async function renderAdminArticles({ user = { id: 1, fullName: 'Admin User', role: 'admin', isEnabled: true } } = {}) {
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
        <MemoryRouter initialEntries={['/admin/articles']}>
          <Routes>
            <Route path="/admin/articles" element={<AdminArticlesPage />} />
            <Route path="/login" element={<div>Login Page</div>} />
          </Routes>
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

describe('AdminArticlesPage', () => {
  it('defaults to pending_review filter, loads queue, fetches authoritative detail, and renders no mutation buttons', async () => {
    const firstItem = makeAdminArticle({
      id: 11,
      title: 'Managing Blood Pressure',
      bodyMarkdown: '## Guidance\n\n<script>alert(1)</script>\n\n[bad](javascript:alert(1))\n\n[WHO](https://www.who.int)',
    })
    const secondItem = makeAdminArticle({
      id: 12,
      title: '',
      language: 'hi',
      author: { id: 12, fullName: 'Dr. Arjun Verma', qualification: 'MBBS', isEnabled: true, verificationStatus: 'approved' },
      status: 'published',
      lastEditedAfterPublishAt: '2026-11-28T11:00:00.000Z',
      publishedAt: '2026-11-20T10:00:00.000Z',
      rejectionReason: null,
      archiveReason: 'Older guidance replaced.',
    })

    articleApiMock.listAdminArticles.mockResolvedValueOnce({ items: [firstItem, secondItem], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: firstItem })
      .mockResolvedValueOnce({ article: secondItem })

    const { host, root } = await renderAdminArticles()

    expect(articleApiMock.listAdminArticles).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'pending_review',
        editedAfterPublish: undefined,
        limit: 20,
        offset: 0,
        signal: expect.any(AbortSignal),
      }),
    )
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledWith(11, expect.any(AbortSignal))
    expect(host.textContent).toContain('Dr. Priya Nair · MBBS, MD')
    expect(host.textContent).toContain('Enabled · Approved')
    expect(host.textContent).toContain('not a guarantee of clinical or medical accuracy')
    expect(host.textContent).toContain('Untitled draft')
    expect(host.textContent).toContain('Edited after publish')

    // Safe Markdown rendering in review panel.
    const body = host.querySelector('[data-testid="admin-article-body"]')
    expect(body.querySelector('script')).toBeNull()
    const links = [...body.querySelectorAll('a')]
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('https://www.who.int/')

    // No moderation action buttons in Phase 3D.1.
    const buttonTexts = [...host.querySelectorAll('button')].map(btn => btn.textContent.trim())
    expect(buttonTexts).not.toContain('Approve')
    expect(buttonTexts).not.toContain('Reject')
    expect(buttonTexts).not.toContain('Archive')

    // Selecting second article fetches authoritative detail for 12.
    const queueButtons = [...host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')]
    await act(async () => {
      queueButtons[1].click()
      await Promise.resolve()
    })
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledWith(12, expect.any(AbortSignal))
    expect(host.textContent).toContain('Dr. Arjun Verma · MBBS')
    expect(host.textContent).toContain('Older guidance replaced.')
    await act(async () => root.unmount())
  })

  it('supports all status filters and editedAfterPublish toggle', async () => {
    articleApiMock.listAdminArticles.mockResolvedValue({ items: [], hasMore: false })

    const { host, root } = await renderAdminArticles()

    for (const [label, expectedStatus] of [
      ['All', undefined],
      ['Draft', 'draft'],
      ['Published', 'published'],
      ['Rejected', 'rejected'],
      ['Archived', 'archived'],
      ['Pending review', 'pending_review'],
    ]) {
      const btn = [...host.querySelectorAll('[role="group"] button')].find(item => item.textContent === label)
      await act(async () => {
        btn.click()
        await Promise.resolve()
      })
      expect(articleApiMock.listAdminArticles).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: expectedStatus, editedAfterPublish: undefined, limit: 20, offset: 0 }),
      )
    }

    const checkbox = host.querySelector('input[type="checkbox"]')
    await act(async () => {
      checkbox.click()
      await Promise.resolve()
    })
    expect(articleApiMock.listAdminArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'pending_review', editedAfterPublish: true, limit: 20, offset: 0 }),
    )
    expect(host.querySelector('[role="note"]')?.textContent).toContain('Edited-after-publish combines with the selected status filter')
    await act(async () => root.unmount())
  })

  it('tracks raw server offset independently and deduplicates overlapping pagination results', async () => {
    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({
        items: [
          makeAdminArticle({ id: 1, title: 'One' }),
          makeAdminArticle({ id: 1, title: 'One Dup' }),
          makeAdminArticle({ id: 2, title: 'Two' }),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [
          makeAdminArticle({ id: 2, title: 'Two Overlap' }),
          makeAdminArticle({ id: 3, title: 'Three' }),
        ],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        items: [makeAdminArticle({ id: 4, title: 'Four' })],
        hasMore: false,
      })
    articleApiMock.getAdminArticle.mockResolvedValue({ article: makeAdminArticle({ id: 1, title: 'One' }) })

    const { host, root } = await renderAdminArticles()
    const queueItems = () => host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')
    const loadMoreBtn = () => [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    expect(queueItems()).toHaveLength(2)

    await act(async () => {
      loadMoreBtn().click()
      await Promise.resolve()
    })
    expect(articleApiMock.listAdminArticles).toHaveBeenNthCalledWith(2, expect.objectContaining({ offset: 3 }))
    expect(queueItems()).toHaveLength(3)

    await act(async () => {
      loadMoreBtn().click()
      await Promise.resolve()
    })
    expect(articleApiMock.listAdminArticles).toHaveBeenNthCalledWith(3, expect.objectContaining({ offset: 5 }))
    expect(queueItems()).toHaveLength(4)
    expect(loadMoreBtn()).toBeUndefined()
    await act(async () => root.unmount())
  })

  it('ignores stale queue and detail responses and cancels in-flight requests on unmount', async () => {
    const queue1 = createDeferred()
    const queue2 = createDeferred()
    let capturedSignal = null
    articleApiMock.listAdminArticles
      .mockImplementationOnce(({ signal }) => {
        capturedSignal = signal
        return queue1.promise
      })
      .mockReturnValueOnce(queue2.promise)

    const detail1 = createDeferred()
    const detail2 = createDeferred()
    articleApiMock.getAdminArticle
      .mockReturnValueOnce(detail1.promise)
      .mockReturnValueOnce(detail2.promise)

    const { host, root } = await renderAdminArticles()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading moderation queue')

    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
    })
    expect(capturedSignal.aborted).toBe(true)

    await act(async () => {
      queue2.resolve({
        items: [makeAdminArticle({ id: 21, title: 'Fresh Queue Item' }), makeAdminArticle({ id: 22, title: 'Second Item' })],
        hasMore: false,
      })
      await Promise.resolve()
    })
    await act(async () => {
      queue1.resolve({ items: [makeAdminArticle({ id: 99, title: 'Stale Queue Item' })], hasMore: false })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh Queue Item')
    expect(host.textContent).not.toContain('Stale Queue Item')

    // Switch detail selection before first detail resolves.
    const queueBtns = [...host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')]
    await act(async () => {
      queueBtns[1].click()
      await Promise.resolve()
    })
    await act(async () => {
      detail2.resolve({ article: makeAdminArticle({ id: 22, title: 'Second Item', bodyMarkdown: 'Fresh detail body' }) })
      await Promise.resolve()
    })
    await act(async () => {
      detail1.resolve({ article: makeAdminArticle({ id: 21, title: 'Fresh Queue Item', bodyMarkdown: 'Stale detail body' }) })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh detail body')
    expect(host.textContent).not.toContain('Stale detail body')

    await act(async () => root.unmount())
  })

  it('handles network errors with retry and clears private queue/detail content on authorization errors', async () => {
    articleApiMock.listAdminArticles
      .mockRejectedValueOnce(new Error('Queue timeout'))
      .mockResolvedValueOnce({ items: [makeAdminArticle({ id: 30, title: 'Sensitive Queue Title' })], hasMore: true })
      .mockRejectedValueOnce(Object.assign(new Error('An enabled Admin account is required.'), { status: 403, code: 'ROLE_FORBIDDEN' }))

    articleApiMock.getAdminArticle.mockResolvedValueOnce({
      article: makeAdminArticle({ id: 30, title: 'Sensitive Queue Title', bodyMarkdown: 'Confidential body' }),
    })

    const { host, root } = await renderAdminArticles()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Queue timeout')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Confidential body')

    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')
    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Sensitive Queue Title')
    expect(host.textContent).not.toContain('Confidential body')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Admin access required')
    await act(async () => root.unmount())
  })

  it('clears queue and detail content when detail fetch returns 401/403 and enforces admin-only App routing', async () => {
    articleApiMock.listAdminArticles.mockResolvedValue({
      items: [makeAdminArticle({ id: 40, title: 'Private Article' })],
      hasMore: false,
    })
    articleApiMock.getAdminArticle.mockRejectedValueOnce(
      Object.assign(new Error('Sign in required.'), { status: 401, code: 'AUTHENTICATION_REQUIRED' }),
    )

    const { host, root } = await renderAdminArticles()
    expect(host.textContent).not.toContain('Private Article')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Sign in required')
    expect(host.querySelector('a[href="/login"]')).not.toBeNull()
    await act(async () => root.unmount())

    // Doctor cannot access /admin/articles in App.
    articleApiMock.getAdminArticle.mockResolvedValue({ article: makeAdminArticle({ id: 40, title: 'Private Article' }) })
    authState.value = {
      status: 'authenticated',
      currentUser: { id: 3, fullName: 'Dr. Asha', role: 'doctor', isEnabled: true },
      logout: vi.fn(),
    }
    const appHost = document.createElement('div')
    document.body.append(appHost)
    const appRoot = createRoot(appHost)
    await act(async () => {
      appRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/admin/articles']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })
    expect(appHost.textContent).not.toContain('Health Article Moderation')

    // Admin can access /admin/articles and sees Article Moderation link.
    authState.value = {
      status: 'authenticated',
      currentUser: { id: 1, fullName: 'Admin User', role: 'admin', isEnabled: true },
      logout: vi.fn(),
    }
    await act(async () => {
      appRoot.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/admin/articles']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })
    expect(appHost.textContent).toContain('Health Article Moderation')
    expect(appHost.querySelector('a[href="/admin/articles"]')).not.toBeNull()
    await act(async () => appRoot.unmount())
  })

  it('isolates A -> B -> A selection with fresh GET and hides stale details of A while loading', async () => {
    const itemA = makeAdminArticle({ id: 51, title: 'Article A' })
    const itemB = makeAdminArticle({ id: 52, title: 'Article B' })
    const detailA2Deferred = createDeferred()

    articleApiMock.listAdminArticles.mockResolvedValueOnce({ items: [itemA, itemB], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({
        article: makeAdminArticle({
          id: 51,
          title: 'Article A',
          bodyMarkdown: 'Initial A Body',
          author: { id: 10, fullName: 'Dr. Priya Nair', qualification: 'MBBS', verificationStatus: 'approved' },
        }),
      })
      .mockResolvedValueOnce({ article: makeAdminArticle({ id: 52, title: 'Article B', bodyMarkdown: 'Body B' }) })
      .mockReturnValueOnce(detailA2Deferred.promise)

    const { host, root } = await renderAdminArticles()
    expect(host.textContent).toContain('Initial A Body')
    // Missing author.isEnabled must not be labeled Disabled.
    expect(host.textContent).toContain('Status unavailable · Approved')

    const queueBtns = () => [...host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')]

    await act(async () => {
      queueBtns()[1].click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Body B')

    await act(async () => {
      queueBtns()[0].click()
      await Promise.resolve()
    })
    // Must show loading state and NOT stale Initial A Body while second GET is pending.
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading article details')
    expect(host.textContent).not.toContain('Initial A Body')
    expect(host.querySelector('#admin-article-review-heading')).not.toBeNull()

    await act(async () => {
      detailA2Deferred.resolve({ article: makeAdminArticle({ id: 51, title: 'Article A', bodyMarkdown: 'Fresh A Body' }) })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh A Body')
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledTimes(3)
    await act(async () => root.unmount())
  })

  it('invalidates pending load-more when detail fetch fails with authorization error', async () => {
    const loadMoreDeferred = createDeferred()
    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [makeAdminArticle({ id: 61, title: 'Item 61' })], hasMore: true })
      .mockReturnValueOnce(loadMoreDeferred.promise)

    const detailDeferred = createDeferred()
    articleApiMock.getAdminArticle.mockReturnValueOnce(detailDeferred.promise)

    const { host, root } = await renderAdminArticles()
    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    await act(async () => {
      loadMoreBtn.click()
    })

    await act(async () => {
      detailDeferred.reject(Object.assign(new Error('Account disabled.'), { status: 403, code: 'ACCOUNT_DISABLED' }))
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Item 61')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Account disabled')

    // Resolving the obsolete load-more request must not repopulate private data.
    await act(async () => {
      loadMoreDeferred.resolve({ items: [makeAdminArticle({ id: 62, title: 'Leaked Item 62' })], hasMore: false })
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Leaked Item 62')
    await act(async () => root.unmount())
  })

  it('preserves queue results on ordinary load-more network failure and retries at the same offset', async () => {
    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [makeAdminArticle({ id: 71, title: 'Queue Page 1' })], hasMore: true })
      .mockRejectedValueOnce(new Error('Temporary network error'))
      .mockResolvedValueOnce({ items: [makeAdminArticle({ id: 72, title: 'Queue Page 2' })], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValue({ article: makeAdminArticle({ id: 71, title: 'Queue Page 1' }) })

    const { host, root } = await renderAdminArticles()
    const loadMoreBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more')

    await act(async () => {
      loadMoreBtn.click()
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Queue Page 1')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Temporary network error')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })

    expect(articleApiMock.listAdminArticles).toHaveBeenNthCalledWith(3, expect.objectContaining({ offset: 1, limit: 20 }))
    expect(host.textContent).toContain('Queue Page 1')
    expect(host.textContent).toContain('Queue Page 2')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => root.unmount())
  })
})
