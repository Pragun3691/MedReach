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
  approveAdminArticle: vi.fn(),
  rejectAdminArticle: vi.fn(),
  archiveAdminArticle: vi.fn(),
  listAdminArticleRevisions: vi.fn(),
  listAdminArticleModerationEvents: vi.fn(),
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
      status: 'pending_review',
      lastEditedAfterPublishAt: '2026-11-28T11:00:00.000Z',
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

    // pending_review shows Approve and Reject, not Archive.
    const buttonTexts = [...host.querySelectorAll('button')].map(btn => btn.textContent.trim())
    expect(buttonTexts).toContain('Approve')
    expect(buttonTexts).toContain('Reject')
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
    expect(articleApiMock.listAdminArticles).toHaveBeenCalledTimes(1)
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledTimes(1)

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

  it('approves pending_review article with exact version, refreshes queue, and shows success notice', async () => {
    const pending = makeAdminArticle({ id: 81, title: 'Pending Wellness', status: 'pending_review', version: 4 })
    const approved = makeAdminArticle({
      id: 81,
      title: 'Pending Wellness',
      status: 'published',
      version: 5,
      publishedAt: '2026-11-29T01:00:00.000Z',
    })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [pending], hasMore: false })
      .mockResolvedValueOnce({ items: [], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: pending })
    articleApiMock.approveAdminArticle.mockResolvedValueOnce({ article: approved })

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    const dialog = host.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('subject to the author')

    await act(async () => {
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish')
      confirmBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.approveAdminArticle).toHaveBeenCalledWith(81, 4)
    expect(articleApiMock.listAdminArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'pending_review', offset: 0 }),
    )
    expect(host.textContent).toContain('Approved "Pending Wellness" and published.')
    expect(host.textContent).toContain('No articles remain in this filtered queue.')
    expect(host.textContent).toContain('Version 5')
    await act(async () => root.unmount())
  })

  it('validates rejection reason, submits trimmed reason, and archives published articles', async () => {
    const pending = makeAdminArticle({ id: 82, title: 'Needs Citations', status: 'pending_review', version: 2 })
    const rejected = makeAdminArticle({
      id: 82,
      title: 'Needs Citations',
      status: 'rejected',
      version: 3,
      rejectionReason: 'Please add clinical references.',
    })
    const published = makeAdminArticle({ id: 83, title: 'Outdated Guide', status: 'published', version: 6 })
    const archived = makeAdminArticle({
      id: 83,
      title: 'Outdated Guide',
      status: 'archived',
      version: 7,
      archiveReason: 'Superseded by 2026 guidelines.',
    })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [pending], hasMore: false })
      .mockResolvedValueOnce({ items: [], hasMore: false })
      .mockResolvedValueOnce({ items: [published], hasMore: false })
      .mockResolvedValueOnce({ items: [], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: pending })
      .mockResolvedValueOnce({ article: published })
    articleApiMock.rejectAdminArticle.mockResolvedValueOnce({ article: rejected })
    articleApiMock.archiveAdminArticle.mockResolvedValueOnce({ article: archived })

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Reject').click()
    })

    // Blank reason is rejected client-side.
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Reject article').click()
    })
    expect(articleApiMock.rejectAdminArticle).not.toHaveBeenCalled()
    expect(host.querySelector('#moderation-reason-error')?.textContent).toContain('Enter a reason')

    // Valid trimmed reason submits.
    await act(async () => {
      const textarea = host.querySelector('#moderation-reason-input')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, '  Please add clinical references.  ')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      textarea.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Reject article').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.rejectAdminArticle).toHaveBeenCalledWith(82, {
      version: 2,
      reason: 'Please add clinical references.',
    })
    expect(host.textContent).toContain('Rejected "Needs Citations"')

    // Switch to Published filter, select published item, and archive it.
    await act(async () => {
      [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published').click()
      await Promise.resolve()
      await Promise.resolve()
    })
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Archive').click()
    })
    await act(async () => {
      const textarea = host.querySelector('#moderation-reason-input')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      setter?.call(textarea, 'Superseded by 2026 guidelines.')
      textarea.dispatchEvent(new Event('input', { bubbles: true }))
      textarea.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Archive article').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.archiveAdminArticle).toHaveBeenCalledWith(83, {
      version: 6,
      reason: 'Superseded by 2026 guidelines.',
    })
    expect(host.textContent).toContain('Archived "Outdated Guide"')
    await act(async () => root.unmount())
  })

  it.each([
    ['draft', 'Draft'],
    ['rejected', 'Rejected'],
    ['archived', 'Archived'],
  ])('renders no moderation action buttons for %s status', async (status, filterLabel) => {
    const item = makeAdminArticle({ id: 84, title: `Status ${status}`, status })
    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [], hasMore: false })
      .mockResolvedValueOnce({ items: [item], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item })

    const { host, root } = await renderAdminArticles()
    await act(async () => {
      [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === filterLabel).click()
      await Promise.resolve()
      await Promise.resolve()
    })
    const buttonTexts = [...host.querySelectorAll('button')].map(btn => btn.textContent.trim())
    expect(buttonTexts).not.toContain('Approve')
    expect(buttonTexts).not.toContain('Reject')
    expect(buttonTexts).not.toContain('Archive')
    await act(async () => root.unmount())
  })

  it('prevents rapid duplicate mutation clicks and handles conflict, DOCTOR_UNAVAILABLE, and uncertain network errors', async () => {
    const approveDeferred = createDeferred()
    const pending = makeAdminArticle({ id: 85, title: 'Conflict Test', status: 'pending_review', version: 2 })
    const latest = makeAdminArticle({ id: 85, title: 'Conflict Test Reloaded', status: 'pending_review', version: 3 })

    articleApiMock.listAdminArticles.mockResolvedValueOnce({ items: [pending], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: pending })
      .mockResolvedValueOnce({ article: latest })
    articleApiMock.approveAdminArticle
      .mockReturnValueOnce(approveDeferred.promise)
      .mockRejectedValueOnce(Object.assign(new Error('The author Doctor account is unavailable or unapproved.'), {
        status: 409,
        code: 'DOCTOR_UNAVAILABLE',
      }))
      .mockRejectedValueOnce(new Error('Connection lost'))

    const { host, root } = await renderAdminArticles()
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })

    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      const confirmBtn = [...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish')
      confirmBtn.click()
      confirmBtn.click()
    })
    expect(articleApiMock.approveAdminArticle).toHaveBeenCalledTimes(1)

    await act(async () => {
      approveDeferred.reject(Object.assign(new Error('Article changed.'), { status: 409, code: 'ARTICLE_CONFLICT' }))
      await Promise.resolve()
    })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Article state conflict')

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Reload latest article').click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Conflict Test Reloaded')

    // DOCTOR_UNAVAILABLE shows author eligibility conflict without clearing admin workspace.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Author eligibility conflict')
    expect(host.textContent).toContain('Conflict Test Reloaded')

    // Uncertain network error warns to reload without auto-retrying.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
      await Promise.resolve()
    })
    expect(articleApiMock.approveAdminArticle).toHaveBeenCalledTimes(3)
    expect(host.querySelector('[role="dialog"] [role="alert"]')?.textContent).toContain('moderation status may have changed on the server')
    await act(async () => root.unmount())
  })

  it('isolates A -> B -> A mutations and refreshes authoritative detail when earlier mutation succeeds', async () => {
    const approveADeferred = createDeferred()
    const itemA = makeAdminArticle({ id: 91, title: 'Article A', status: 'pending_review', version: 1 })
    const itemB = makeAdminArticle({ id: 92, title: 'Article B', status: 'pending_review', version: 1 })
    const authoritativeA = makeAdminArticle({ id: 91, title: 'Article A', status: 'published', version: 3 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [itemA, itemB], hasMore: false })
      .mockResolvedValueOnce({ items: [itemB], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: itemA })
      .mockResolvedValueOnce({ article: itemB })
      .mockResolvedValueOnce({ article: makeAdminArticle({ id: 91, title: 'Article A', status: 'pending_review', version: 2 }) })
      .mockResolvedValueOnce({ article: authoritativeA })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveADeferred.promise)

    const { host, root } = await renderAdminArticles()
    const queueBtns = () => [...host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')]

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // Switch A -> B -> A while A's first approval is still pending.
    await act(async () => {
      queueBtns()[1].click()
      await Promise.resolve()
    })
    await act(async () => {
      queueBtns()[0].click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Version 2')

    // Resolving old A's approval triggers authoritative detail + queue refresh rather than injecting Version 99.
    await act(async () => {
      approveADeferred.resolve({ article: makeAdminArticle({ id: 91, title: 'Article A', status: 'published', version: 99 }) })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledTimes(4)
    expect(host.textContent).toContain('Version 3')
    expect(host.textContent).not.toContain('Version 99')
    expect(host.textContent).toContain('Approved "Article A" and published.')
    await act(async () => root.unmount())
  })

  it('loads revision history with safe historical snapshot, moderation events, retries, and cancels on unmount', async () => {
    const item = makeAdminArticle({ id: 105, title: 'History Test Article', status: 'pending_review', version: 3 })
    const eventsDeferred = createDeferred()
    let capturedEventsSignal = null

    articleApiMock.listAdminArticles.mockResolvedValueOnce({ items: [item], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item })
    articleApiMock.listAdminArticleRevisions
      .mockRejectedValueOnce(new Error('Revisions service down'))
      .mockResolvedValueOnce({
        revisions: [
          {
            id: 2,
            articleId: 105,
            revisionNumber: 2,
            articleVersion: 3,
            category: { id: 2, slug: 'heart-care', nameEn: 'Heart Care', nameHi: 'हृदय देखभाल' },
            language: 'en',
            title: 'Revised Snapshot Title',
            summary: 'Updated summary',
            bodyMarkdown: 'Historical body <script>alert(1)</script>',
            changeType: 'published_edit',
            createdByUserId: 10,
            createdByName: 'Dr. Priya Nair',
            createdAt: '2026-11-28T12:00:00.000Z',
          },
        ],
      })
    articleApiMock.listAdminArticleModerationEvents
      .mockResolvedValueOnce({
        events: [
          {
            id: 1,
            articleId: 105,
            revisionId: 2,
            revisionNumber: 2,
            articleVersion: 3,
            action: 'rejected',
            fromStatus: 'pending_review',
            toStatus: 'rejected',
            reason: 'Add references.',
            actorUserId: 1,
            actorName: 'Admin User',
            actorRole: 'admin',
            createdAt: '2026-11-28T11:00:00.000Z',
          },
        ],
      })
      .mockImplementationOnce((_id, signal) => {
        capturedEventsSignal = signal
        return eventsDeferred.promise
      })

    const { host, root } = await renderAdminArticles()

    // Open revisions -> initial error -> retry -> view historical snapshot.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Revision history')).click()
      await Promise.resolve()
    })
    expect(host.querySelector('#admin-revisions-panel [role="alert"]')?.textContent).toContain('Revisions service down')

    await act(async () => {
      host.querySelector('#admin-revisions-panel [role="alert"] button').click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Revision #2 · v3')

    await act(async () => {
      host.querySelector('#admin-revisions-panel button[aria-pressed]').click()
    })
    const snapshot = host.querySelector('[data-testid="historical-revision-snapshot"]')
    expect(snapshot.textContent).toContain('Historical snapshot — Revision #2 (Read-only)')
    expect(snapshot.querySelector('script')).toBeNull()

    // Open moderation events.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Moderation events')).click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Events are listed newest first.')
    expect(host.textContent).toContain('Rejected')
    expect(host.textContent).toContain('Add references.')

    // Trigger close then reopen on events and verify loading state before unmount abort.
    const toggleBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Moderation events'))
    await act(async () => {
      toggleBtn.click()
    })
    await act(async () => {
      toggleBtn.click()
    })
    expect(host.querySelector('#admin-moderation-events-panel [role="status"]')?.textContent).toContain('Loading moderation events')
    expect(capturedEventsSignal).toBeInstanceOf(AbortSignal)
    expect(capturedEventsSignal.aborted).toBe(false)

    await act(async () => root.unmount())
    expect(capturedEventsSignal.aborted).toBe(true)
  })

  it('refreshes queue after successful moderation even when selection switched to another article', async () => {
    const approveDeferred = createDeferred()
    const itemA = makeAdminArticle({ id: 111, title: 'Pending A', status: 'pending_review', version: 1 })
    const itemB = makeAdminArticle({ id: 112, title: 'Pending B', status: 'pending_review', version: 1 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [itemA, itemB], hasMore: false })
      .mockResolvedValueOnce({ items: [itemB], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: itemA })
      .mockResolvedValueOnce({ article: itemB })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // Switch to B while A's approval is still in-flight.
    const queueBtns = [...host.querySelectorAll('section[aria-label="Moderation queue"] button[aria-pressed]')]
    await act(async () => {
      queueBtns[1].click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Pending B')

    await act(async () => {
      approveDeferred.resolve({ article: { ...itemA, status: 'published', version: 2 } })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.listAdminArticles).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Approved "Pending A" and published.')
    expect(host.querySelector('section[aria-label="Moderation queue"]').textContent).not.toContain('Pending A')
    expect(host.querySelector('#admin-article-review-heading')?.textContent).toContain('Pending B')
    await act(async () => root.unmount())
  })

  it('refreshes using currently active filters when filters change during a pending moderation mutation', async () => {
    const approveDeferred = createDeferred()
    const itemA = makeAdminArticle({ id: 121, title: 'Pending Filter A', status: 'pending_review', version: 1 })
    const publishedAfter = makeAdminArticle({ id: 121, title: 'Pending Filter A', status: 'published', version: 2 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [itemA], hasMore: false })
      .mockResolvedValueOnce({ items: [], hasMore: false })
      .mockResolvedValueOnce({ items: [publishedAfter], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: itemA })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // Switch filter to Published while approval is still in-flight.
    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
    })

    await act(async () => {
      approveDeferred.resolve({ article: publishedAfter })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.listAdminArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'published', editedAfterPublish: undefined, offset: 0 }),
    )
    expect(host.textContent).toContain('Pending Filter A')
    await act(async () => root.unmount())
  })

  it('aborts pending load-more during moderation refresh, keeps load-more disabled while refreshing, and keeps pagination usable after refresh', async () => {
    const loadMoreDeferred = createDeferred()
    const refreshDeferred = createDeferred()
    let capturedLoadMoreSignal = null

    const item1 = makeAdminArticle({ id: 131, title: 'Queue Item 1', status: 'pending_review', version: 1 })
    const item2 = makeAdminArticle({ id: 132, title: 'Queue Item 2', status: 'pending_review', version: 1 })
    const item3 = makeAdminArticle({ id: 133, title: 'Queue Item 3', status: 'pending_review', version: 1 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [item1], hasMore: true })
      .mockImplementationOnce(({ signal }) => {
        capturedLoadMoreSignal = signal
        return loadMoreDeferred.promise
      })
      .mockReturnValueOnce(refreshDeferred.promise)
      .mockResolvedValueOnce({ items: [item3], hasMore: false })

    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item1 })
    articleApiMock.approveAdminArticle.mockResolvedValueOnce({ article: { ...item1, status: 'published', version: 2 } })

    const { host, root } = await renderAdminArticles()

    // Start load-more so it is pending when moderation completes.
    const loadMoreBtn = () => [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Load more') || btn.textContent.includes('Loading more'))
    await act(async () => {
      loadMoreBtn().click()
    })
    expect(capturedLoadMoreSignal.aborted).toBe(false)

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
      await Promise.resolve()
    })

    expect(capturedLoadMoreSignal.aborted).toBe(true)
    expect(host.textContent).toContain('Refreshing moderation queue')

    await act(async () => {
      refreshDeferred.resolve({ items: [item2], hasMore: true })
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Refreshing moderation queue')
    expect(loadMoreBtn()).toBeDefined()
    expect(loadMoreBtn().disabled).toBe(false)

    // Pagination remains usable from the reset offset.
    await act(async () => {
      loadMoreBtn().click()
      await Promise.resolve()
    })
    expect(articleApiMock.listAdminArticles).toHaveBeenNthCalledWith(4, expect.objectContaining({ offset: 1, limit: 20 }))
    expect(host.textContent).toContain('Queue Item 3')
    await act(async () => root.unmount())
  })

  it('retries failed post-moderation refresh at offset 0 without retrying mutation and preserves moderation notice', async () => {
    const item = makeAdminArticle({ id: 141, title: 'Retry Refresh Item', status: 'pending_review', version: 2 })
    const approved = { ...item, status: 'published', version: 3 }

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [item], hasMore: false })
      .mockRejectedValueOnce(new Error('Refresh timed out'))
      .mockResolvedValueOnce({ items: [], hasMore: false })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item })
    articleApiMock.approveAdminArticle.mockResolvedValueOnce({ article: approved })

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Approved "Retry Refresh Item" and published.')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Moderation succeeded, but we could not refresh the queue')

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Try again').click()
      await Promise.resolve()
    })

    expect(articleApiMock.approveAdminArticle).toHaveBeenCalledTimes(1)
    expect(articleApiMock.listAdminArticles).toHaveBeenNthCalledWith(3, expect.objectContaining({ status: 'pending_review', offset: 0 }))
    expect(host.textContent).toContain('Approved "Retry Refresh Item" and published.')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('aborts pending post-moderation refresh on workspace unmount', async () => {
    const item = makeAdminArticle({ id: 151, title: 'Unmount Refresh Item', status: 'pending_review', version: 1 })
    const refreshDeferred = createDeferred()
    let capturedRefreshSignal = null

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [item], hasMore: false })
      .mockImplementationOnce(({ signal }) => {
        capturedRefreshSignal = signal
        return refreshDeferred.promise
      })
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item })
    articleApiMock.approveAdminArticle.mockResolvedValueOnce({ article: { ...item, status: 'published', version: 2 } })

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
      await Promise.resolve()
    })

    expect(capturedRefreshSignal).toBeInstanceOf(AbortSignal)
    expect(capturedRefreshSignal.aborted).toBe(false)

    await act(async () => root.unmount())
    expect(capturedRefreshSignal.aborted).toBe(true)
  })

  it('ignores late mutation success after workspace authorization failure without repopulating private data', async () => {
    const item = makeAdminArticle({ id: 161, title: 'Sensitive Auth Item', status: 'pending_review', version: 1 })
    const approveDeferred = createDeferred()

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [item], hasMore: true })
      .mockRejectedValueOnce(Object.assign(new Error('Account disabled.'), { status: 403, code: 'ACCOUNT_DISABLED' }))
    articleApiMock.getAdminArticle.mockResolvedValueOnce({ article: item })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // Trigger authorization failure via load-more before approval resolves.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Account disabled')

    await act(async () => {
      approveDeferred.resolve({ article: { ...item, status: 'published', version: 2 } })
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(articleApiMock.listAdminArticles).toHaveBeenCalledTimes(2)
    expect(host.textContent).not.toContain('Sensitive Auth Item')
    expect(host.textContent).not.toContain('Approved "Sensitive Auth Item"')
    await act(async () => root.unmount())
  })

  it('settles initial loading, selects first result, and recovers on replacement refresh when moderation resolves during pending filter load', async () => {
    const approveDeferred = createDeferred()
    const initialFilterDeferred = createDeferred()
    const replacementRefreshDeferred = createDeferred()
    let capturedInitialFilterSignal = null

    const pendingItem = makeAdminArticle({ id: 171, title: 'Pending Race Item', status: 'pending_review', version: 1 })
    const publishedItem = makeAdminArticle({ id: 171, title: 'Pending Race Item', status: 'published', version: 2 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [pendingItem], hasMore: false })
      .mockImplementationOnce(({ signal }) => {
        capturedInitialFilterSignal = signal
        return initialFilterDeferred.promise
      })
      .mockReturnValueOnce(replacementRefreshDeferred.promise)

    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: pendingItem })
      .mockResolvedValueOnce({ article: publishedItem })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    // 1. Start moderation.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // 2. Change active filter; 3. Keep new initial queue request pending.
    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Loading moderation queue')
    expect(capturedInitialFilterSignal.aborted).toBe(false)

    // 4. Resolve moderation mutation -> 5. Initial queue request is aborted.
    await act(async () => {
      approveDeferred.resolve({ article: publishedItem })
      await Promise.resolve()
    })
    expect(capturedInitialFilterSignal.aborted).toBe(true)
    expect(host.textContent).toContain('Refreshing moderation queue')
    expect(host.textContent).not.toContain('Loading moderation queue')

    // 6. Resolve replacement refresh -> 7. Fresh queue results, auto-selected first item, no stuck loading.
    await act(async () => {
      replacementRefreshDeferred.resolve({ items: [publishedItem], hasMore: false })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Loading moderation queue')
    expect(host.textContent).not.toContain('Refreshing moderation queue')
    expect(host.textContent).toContain('Pending Race Item')
    expect(articleApiMock.getAdminArticle).toHaveBeenCalledTimes(2)
    expect(articleApiMock.getAdminArticle).toHaveBeenLastCalledWith(171, expect.any(AbortSignal))
    await act(async () => root.unmount())
  })

  it('settles initial loading and allows offset-0 retry when replacement refresh fails', async () => {
    const approveDeferred = createDeferred()
    const initialFilterDeferred = createDeferred()
    const replacementRefreshDeferred = createDeferred()

    const pendingItem = makeAdminArticle({ id: 172, title: 'Failed Replacement Item', status: 'pending_review', version: 1 })
    const publishedItem = makeAdminArticle({ id: 172, title: 'Failed Replacement Item', status: 'published', version: 2 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [pendingItem], hasMore: false })
      .mockReturnValueOnce(initialFilterDeferred.promise)
      .mockReturnValueOnce(replacementRefreshDeferred.promise)
      .mockResolvedValueOnce({ items: [publishedItem], hasMore: false })

    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: pendingItem })
      .mockResolvedValueOnce({ article: publishedItem })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(approveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
    })

    await act(async () => {
      approveDeferred.resolve({ article: publishedItem })
      await Promise.resolve()
    })

    await act(async () => {
      replacementRefreshDeferred.reject(new Error('Replacement refresh failed'))
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Loading moderation queue')
    expect(host.textContent).not.toContain('Refreshing moderation queue')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Moderation succeeded, but we could not refresh the queue')

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Try again').click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(articleApiMock.approveAdminArticle).toHaveBeenCalledTimes(1)
    expect(articleApiMock.listAdminArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'published', offset: 0 }),
    )
    expect(host.textContent).toContain('Failed Replacement Item')
    await act(async () => root.unmount())
  })

  it('enforces authorization generation so filter changes do not revive old callbacks and late auth failures do not affect newly authorized sessions', async () => {
    const oldApproveDeferred = createDeferred()
    const filterQueueDeferred = createDeferred()

    const oldItem = makeAdminArticle({ id: 181, title: 'Old Private Title', status: 'pending_review', version: 1 })
    const newItem = makeAdminArticle({ id: 182, title: 'Fresh Authorized Title', status: 'published', version: 4 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [oldItem], hasMore: true })
      .mockRejectedValueOnce(Object.assign(new Error('Account disabled.'), { status: 403, code: 'ACCOUNT_DISABLED' }))
      .mockReturnValueOnce(filterQueueDeferred.promise)

    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: oldItem })
      .mockResolvedValueOnce({ article: newItem })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(oldApproveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    // Start an operation in generation 0.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    // Trigger auth failure -> invalidates generation 0.
    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Account disabled')

    // Filter change alone does NOT establish authorization.
    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
    })

    // Fresh authorized read succeeds and establishes a new session generation.
    await act(async () => {
      filterQueueDeferred.resolve({ items: [newItem], hasMore: false })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh Authorized Title')

    // Old moderation callback resolving from pre-failure generation must be ignored.
    await act(async () => {
      oldApproveDeferred.resolve({ article: { ...oldItem, status: 'published', version: 2 } })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Old Private Title')
    expect(host.textContent).not.toContain('Approved "Old Private Title"')
    expect(articleApiMock.listAdminArticles).toHaveBeenCalledTimes(3)
    await act(async () => root.unmount())
  })

  it('ignores late authorization failures from obsolete operations after a fresh authorized session is established', async () => {
    const oldApproveDeferred = createDeferred()
    const oldItem = makeAdminArticle({ id: 191, title: 'Obsolete Item', status: 'pending_review', version: 1 })
    const freshItem = makeAdminArticle({ id: 192, title: 'Recovered Session Item', status: 'published', version: 2 })

    articleApiMock.listAdminArticles
      .mockResolvedValueOnce({ items: [oldItem], hasMore: true })
      .mockRejectedValueOnce(Object.assign(new Error('Session expired.'), { status: 401, code: 'AUTHENTICATION_REQUIRED' }))
      .mockResolvedValueOnce({ items: [freshItem], hasMore: false })
    articleApiMock.getAdminArticle
      .mockResolvedValueOnce({ article: oldItem })
      .mockResolvedValueOnce({ article: freshItem })
    articleApiMock.approveAdminArticle.mockReturnValueOnce(oldApproveDeferred.promise)

    const { host, root } = await renderAdminArticles()

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve').click()
    })
    await act(async () => {
      const dialog = host.querySelector('[role="dialog"]')
      ;[...dialog.querySelectorAll('button')].find(btn => btn.textContent.trim() === 'Approve & publish').click()
    })

    await act(async () => {
      [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Load more').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Sign in required')

    // Recover via filter change + fresh authorized read.
    const publishedBtn = [...host.querySelectorAll('[role="group"] button')].find(btn => btn.textContent === 'Published')
    await act(async () => {
      publishedBtn.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Recovered Session Item')

    // Late 401 from obsolete operation must not clear the newly authorized session.
    await act(async () => {
      oldApproveDeferred.reject(Object.assign(new Error('Obsolete 401'), { status: 401, code: 'AUTHENTICATION_REQUIRED' }))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Recovered Session Item')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    await act(async () => root.unmount())
  })
})
