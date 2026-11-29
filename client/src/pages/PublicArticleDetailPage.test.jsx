// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { HealthHubPage } from './HealthHubPage.jsx'
import { PublicArticleDetailPage } from './PublicArticleDetailPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listArticleCategories: vi.fn(),
  listPublicArticles: vi.fn(),
  getPublicArticle: vi.fn(),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMock)
vi.mock('../lib/articleApi.js', () => articleApiMock)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SEEDED_CATEGORIES = [
  { id: 1, slug: 'general-health', nameEn: 'General Health', nameHi: 'सामान्य स्वास्थ्य', displayOrder: 1 },
  { id: 4, slug: 'heart-health', nameEn: 'Heart Health', nameHi: 'हृदय स्वास्थ्य', displayOrder: 4 },
]

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makePublicDetailArticle(overrides = {}) {
  return {
    id: 42,
    language: 'en',
    title: 'Understanding Blood Pressure Readings',
    summary: 'How systolic and diastolic numbers guide everyday heart care.',
    bodyMarkdown: '## Overview\n\n<script>alert(1)</script>\n\n![img](https://evil.example/a.png)\n\n[Bad](javascript:alert(1))\n\n[WHO](https://www.who.int)',
    coverImageAlt: null,
    category: {
      id: 4,
      slug: 'heart-health',
      nameEn: 'Heart Health',
      nameHi: 'हृदय स्वास्थ्य',
    },
    author: {
      id: 7,
      fullName: 'Dr. Priya Nair',
      qualification: 'MBBS, MD',
      specializations: [{ id: 2, name: 'Cardiology' }],
    },
    publishedAt: '2026-11-20T09:00:00.000Z',
    updatedAt: '2026-11-25T10:30:00.000Z',
    ...overrides,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

async function renderDetail(initialEntry = '/health-hub/42') {
  authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <LocationProbe />
          <Routes>
            <Route path="/health-hub" element={<HealthHubPage />} />
            <Route path="/health-hub/" element={<HealthHubPage />} />
            <Route path="/health-hub/:id" element={<PublicArticleDetailPage />} />
            <Route path="/doctors/:doctorId" element={<div>Doctor Profile Page</div>} />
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
  articleApiMock.getPublicArticle.mockReset()
  window.localStorage.clear()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  articleApiMock.listArticleCategories.mockResolvedValue({ items: SEEDED_CATEGORIES })
  articleApiMock.listPublicArticles.mockResolvedValue({ items: [], total: 0, limit: 12, offset: 0 })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('PublicArticleDetailPage', () => {
  it('loads public article detail without login, renders safe Markdown, author profile link, updated date, and disclaimer', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({ article: makePublicDetailArticle() })

    const { host, root } = await renderDetail('/health-hub/42')

    expect(articleApiMock.getPublicArticle).toHaveBeenCalledWith(42, expect.any(AbortSignal))
    expect(host.textContent).toContain('Understanding Blood Pressure Readings')
    expect(host.textContent).toContain('How systolic and diastolic numbers guide everyday heart care.')
    expect(host.textContent).toContain('Dr. Priya Nair')
    expect(host.textContent).toContain('MBBS, MD')
    expect(host.textContent).toContain('Cardiology')
    expect(host.textContent).toContain('Updated')
    expect(host.querySelector('a[href="/doctors/7"]')).not.toBeNull()
    expect(host.querySelector('a[href="/health-hub"]')).not.toBeNull()
    expect(host.querySelector('[role="note"]')?.textContent).toContain('not a substitute for professional medical advice')

    // Safe Markdown rendering: strips script, remote images, and javascript: links.
    const body = host.querySelector('[data-testid="public-article-body"]')
    expect(body.getAttribute('lang')).toBe('en')
    expect(body.querySelector('script')).toBeNull()
    expect(body.querySelector('img')).toBeNull()
    const links = [...body.querySelectorAll('a')]
    expect(links).toHaveLength(1)
    expect(links[0].getAttribute('href')).toBe('https://www.who.int/')
    await act(async () => root.unmount())
  })

  it('navigates from listing card to detail and preserves listing filters on Back to articles while rejecting unsafe returnTo', async () => {
    const item = makePublicDetailArticle({ id: 55, title: 'Cardio Walking Guide' })
    articleApiMock.listPublicArticles.mockResolvedValue({
      items: [item],
      total: 1,
      limit: 12,
      offset: 0,
    })
    articleApiMock.getPublicArticle.mockResolvedValue({ article: item })

    const { host, root } = await renderDetail('/health-hub?q=walking&category=heart-health')
    expect(host.textContent).toContain('Cardio Walking Guide')

    const readLink = [...host.querySelectorAll('a')].find(a => a.textContent.includes('Read article'))
    expect(readLink).toBeDefined()

    await act(async () => {
      readLink.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub/55')
    expect(host.textContent).toContain('Written by')

    const backLink = [...host.querySelectorAll('a')].find(a => a.textContent.includes('Back to articles'))
    expect(backLink.getAttribute('href')).toBe('/health-hub?q=walking&category=heart-health')

    await act(async () => {
      backLink.click()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=walking&category=heart-health')
    await act(async () => root.unmount())

    // Trailing-slash listing route /health-hub/?q=heart also preserves filters cleanly.
    const slashRun = await renderDetail('/health-hub/?q=heart')
    const slashReadLink = [...slashRun.host.querySelectorAll('a')].find(a => a.textContent.includes('Read article'))
    await act(async () => {
      slashReadLink.click()
      await Promise.resolve()
      await Promise.resolve()
    })
    const slashBack = [...slashRun.host.querySelectorAll('a')].find(a => a.textContent.includes('Back to articles'))
    expect(slashBack.getAttribute('href')).toBe('/health-hub?q=heart')
    await act(async () => slashRun.root.unmount())

    // Unsafe external, protocol-relative, or unrelated internal returnTo falls back to /health-hub.
    for (const badReturnTo of ['https://evil.example/phish', '//evil.example/phish', '/appointments']) {
      const unsafeRun = await renderDetail({
        pathname: '/health-hub/55',
        state: { returnTo: badReturnTo },
      })
      const safeBack = [...unsafeRun.host.querySelectorAll('a')].find(a => a.textContent.includes('Back to articles'))
      expect(safeBack.getAttribute('href')).toBe('/health-hub')
      await act(async () => unsafeRun.root.unmount())
    }
  })

  it('omits redundant Updated date when updatedAt falls on the same IST calendar day as publishedAt', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicDetailArticle({
        id: 56,
        publishedAt: '2026-11-20T04:00:00.000Z',
        updatedAt: '2026-11-20T12:00:00.000Z',
      }),
    })

    const { host, root } = await renderDetail('/health-hub/56')
    expect(host.textContent).toContain('Published')
    expect(host.textContent).not.toContain('Updated')
    await act(async () => root.unmount())
  })

  it.each(['abc', '0', '01', '-5', '12.5', '9007199254740992'])('handles invalid article ID %s without calling getPublicArticle', async invalidId => {
    const { host, root } = await renderDetail(`/health-hub/${invalidId}`)
    expect(articleApiMock.getPublicArticle).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Article unavailable')
    await act(async () => root.unmount())
  })

  it('handles HTTP 404 unavailable state and network error with retry', async () => {
    articleApiMock.getPublicArticle
      .mockRejectedValueOnce(Object.assign(new Error('Article not found.'), { status: 404, code: 'ARTICLE_NOT_FOUND' }))
      .mockRejectedValueOnce(new Error('Connection timed out'))
      .mockResolvedValueOnce({ article: makePublicDetailArticle({ id: 61, title: 'Recovered Detail' }) })

    const notFoundRun = await renderDetail('/health-hub/60')
    expect(notFoundRun.host.querySelector('[role="alert"]')?.textContent).toContain('Article unavailable')
    expect([...notFoundRun.host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')).toBeUndefined()
    await act(async () => notFoundRun.root.unmount())

    const retryRun = await renderDetail('/health-hub/61')
    expect(retryRun.host.querySelector('[role="alert"]')?.textContent).toContain('We could not load this article')
    expect(retryRun.host.querySelector('[role="alert"]')?.textContent).not.toContain('Connection timed out')

    const retryBtn = [...retryRun.host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })
    expect(retryRun.host.textContent).toContain('Recovered Detail')
    await act(async () => retryRun.root.unmount())
  })

  it('isolates A -> B -> A navigation with deferred requests and aborts pending request on unmount', async () => {
    const a1Deferred = createDeferred()
    const bDeferred = createDeferred()
    const a2Deferred = createDeferred()
    let a1Signal = null
    let a2Signal = null

    articleApiMock.getPublicArticle
      .mockImplementationOnce((_id, signal) => {
        a1Signal = signal
        return a1Deferred.promise
      })
      .mockImplementationOnce(() => bDeferred.promise)
      .mockImplementationOnce((_id, signal) => {
        a2Signal = signal
        return a2Deferred.promise
      })

    function NavControls() {
      const navigate = useNavigate()
      return (
        <>
          <button data-testid="go-102" onClick={() => navigate('/health-hub/102')} type="button">Go 102</button>
          <button data-testid="go-101" onClick={() => navigate('/health-hub/101')} type="button">Go 101</button>
          <button data-testid="go-103" onClick={() => navigate('/health-hub/103')} type="button">Go 103</button>
        </>
      )
    }

    authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/health-hub/101']}>
            <NavControls />
            <Routes>
              <Route path="/health-hub/:id" element={<PublicArticleDetailPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      host.querySelector('[data-testid="go-102"]').click()
      await Promise.resolve()
    })
    expect(a1Signal.aborted).toBe(true)

    await act(async () => {
      host.querySelector('[data-testid="go-101"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading article')

    // Resolving obsolete A1 must not show stale A1 content.
    await act(async () => {
      a1Deferred.resolve({ article: makePublicDetailArticle({ id: 101, title: 'Stale A1 Title' }) })
      await Promise.resolve()
    })
    expect(host.textContent).not.toContain('Stale A1 Title')

    await act(async () => {
      a2Deferred.resolve({ article: makePublicDetailArticle({ id: 101, title: 'Fresh A2 Title' }) })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh A2 Title')

    // Unmount aborts any new in-flight request.
    const unmountDeferred = createDeferred()
    let unmountSignal = null
    articleApiMock.getPublicArticle.mockImplementationOnce((_id, signal) => {
      unmountSignal = signal
      return unmountDeferred.promise
    })
    await act(async () => {
      host.querySelector('[data-testid="go-103"]').click()
      await Promise.resolve()
    })
    expect(a2Signal).toBeInstanceOf(AbortSignal)
    expect(unmountSignal.aborted).toBe(false)
    await act(async () => root.unmount())
    expect(unmountSignal.aborted).toBe(true)
  })

  it('switches interface language to Hindi without refetching and preserves original article content', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicDetailArticle({
        id: 71,
        language: 'en',
        title: 'Original English Detail Title',
        summary: 'Original English summary.',
        bodyMarkdown: 'Original English body content.',
      }),
    })

    const { host, root } = await renderDetail('/health-hub/71')
    expect(articleApiMock.getPublicArticle).toHaveBeenCalledTimes(1)

    await act(async () => {
      host.querySelector('button[lang="hi"]').click()
    })

    expect(articleApiMock.getPublicArticle).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('लेखों पर वापस जाएँ')
    expect(host.textContent).toContain('हृदय स्वास्थ्य')
    expect(host.textContent).toContain('Original English Detail Title')
    expect(host.textContent).toContain('Original English summary.')
    expect(host.textContent).toContain('Original English body content.')
    await act(async () => root.unmount())
  })

  it('loads lazy /health-hub/:id route through App without login', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicDetailArticle({ id: 88, title: 'Lazy Loaded Detail Article' }),
    })
    authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/health-hub/88']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })

    await vi.waitFor(() => {
      expect(host.textContent).toContain('Lazy Loaded Detail Article')
    })
    await act(async () => root.unmount())
  })

  it('renders synthetic demo author as plain text without a doctor profile link while preserving genuine doctor links', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicDetailArticle({
        id: 91,
        author: {
          id: 99,
          fullName: 'MedReach Demo Health Educator (Synthetic)',
          qualification: 'Synthetic Demo Author Account',
          isDemoAuthor: true,
          specializations: [],
        },
      }),
    })

    const { host, root } = await renderDetail('/health-hub/91')

    expect(host.textContent).toContain('MedReach Demo Health Educator (Synthetic)')
    expect(host.textContent).toContain('Demo guide')
    expect(host.querySelector('a[href="/doctors/99"]')).toBeNull()
    await act(async () => root.unmount())

    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicDetailArticle({
        id: 92,
        author: {
          id: 7,
          fullName: 'Dr. Priya Nair',
          qualification: 'MBBS, MD',
          isDemoAuthor: false,
          specializations: [{ id: 2, name: 'Cardiology' }],
        },
      }),
    })

    const genuineRender = await renderDetail('/health-hub/92')
    const profileLink = genuineRender.host.querySelector('a[href="/doctors/7"]')
    expect(profileLink).not.toBeNull()
    expect(profileLink.textContent).toContain('Dr. Priya Nair')
    await act(async () => genuineRender.root.unmount())
  })
})
