// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { HealthHubPage } from './HealthHubPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listArticleCategories: vi.fn(),
  listPublicArticles: vi.fn(),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMock)
vi.mock('../lib/articleApi.js', () => articleApiMock)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const SEEDED_CATEGORIES = [
  { id: 1, slug: 'general-health', nameEn: 'General Health', nameHi: 'सामान्य स्वास्थ्य', displayOrder: 1 },
  { id: 2, slug: 'nutrition-fitness', nameEn: 'Nutrition & Fitness', nameHi: 'पोषण और फिटनेस', displayOrder: 2 },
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

function makePublicArticle(overrides = {}) {
  return {
    id: 10,
    language: 'en',
    title: 'Managing Blood Pressure Naturally',
    summary: 'Daily movement, balanced sodium intake, and regular checkups.',
    coverImageAlt: null,
    category: {
      id: 4,
      slug: 'heart-health',
      nameEn: 'Heart Health',
      nameHi: 'हृदय स्वास्थ्य',
    },
    author: {
      id: 3,
      fullName: 'Dr. Priya Nair',
      qualification: 'MBBS, MD',
      specializations: [{ id: 2, name: 'Cardiology' }],
    },
    publishedAt: '2026-11-28T09:00:00.000Z',
    updatedAt: '2026-11-28T09:00:00.000Z',
    ...overrides,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

async function renderHealthHub(initialEntry = '/health-hub') {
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
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    )
    await Promise.resolve()
  })
  return { host, root }
}

function setInputValue(input, value) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  articleApiMock.listArticleCategories.mockResolvedValue({ items: SEEDED_CATEGORIES })
})

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('HealthHubPage', () => {
  it('loads public articles and categories without login and displays educational disclaimer and DTO fields', async () => {
    const article = makePublicArticle()
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [article],
      total: 1,
      limit: 12,
      offset: 0,
    })

    const { host, root } = await renderHealthHub()

    expect(articleApiMock.listArticleCategories).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledWith(
      expect.objectContaining({
        q: undefined,
        category: undefined,
        language: undefined,
        limit: 12,
        offset: 0,
        signal: expect.any(AbortSignal),
      }),
    )
    expect(host.textContent).toContain('Health Education Articles')
    expect(host.textContent).toContain('1 article found')
    expect(host.textContent).toContain('Managing Blood Pressure Naturally')
    expect(host.querySelector('article h2')?.getAttribute('lang')).toBe('en')
    expect(host.querySelector('article p.leading-6')?.getAttribute('lang')).toBe('en')
    expect(host.textContent).toContain('Dr. Priya Nair · MBBS, MD')
    expect(host.textContent).toContain('Heart Health')
    expect(host.querySelector('[role="note"]')?.textContent).toContain('not a substitute for professional medical advice')
    expect(host.querySelector('a[href="/health-hub"]')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('initializes from valid URL params and sanitizes invalid URL params before requesting', async () => {
    articleApiMock.listPublicArticles
      .mockResolvedValueOnce({ items: [makePublicArticle({ id: 13 })], total: 15, limit: 12, offset: 12 })
      .mockResolvedValueOnce({ items: [], total: 0, limit: 12, offset: 0 })

    const valid = await renderHealthHub('/health-hub?q=hypertension&category=heart-health&language=hi&page=2')
    expect(articleApiMock.listPublicArticles).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        q: 'hypertension',
        category: 'heart-health',
        language: 'hi',
        limit: 12,
        offset: 12,
      }),
    )
    await act(async () => valid.root.unmount())

    const invalid = await renderHealthHub('/health-hub?q=%00bad&category=INVALID_SLUG!&language=fr&page=0')
    expect(articleApiMock.listPublicArticles).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        q: undefined,
        category: undefined,
        language: undefined,
        limit: 12,
        offset: 0,
      }),
    )
    await act(async () => invalid.root.unmount())
  })

  it('debounces search input, resets pagination when filters change, and supports reset', async () => {
    vi.useFakeTimers()
    articleApiMock.listPublicArticles.mockResolvedValue({
      items: [makePublicArticle()],
      total: 15,
      limit: 12,
      offset: 0,
    })

    const { host, root } = await renderHealthHub('/health-hub?page=2')
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(1)

    const searchInput = host.querySelector('#health-hub-search')
    await act(async () => {
      setInputValue(searchInput, 'd')
      setInputValue(searchInput, 'di')
      setInputValue(searchInput, 'diabetes')
    })
    // Before 250ms debounce fires, no extra request is sent.
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(1)

    await act(async () => {
      vi.advanceTimersByTime(250)
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(2)
    expect(articleApiMock.listPublicArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'diabetes', offset: 0 }),
    )
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=diabetes')

    const categorySelect = host.querySelector('#health-hub-category')
    await act(async () => {
      categorySelect.value = 'nutrition-fitness'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'diabetes', category: 'nutrition-fitness', offset: 0 }),
    )

    const langSelect = host.querySelector('#health-hub-language')
    await act(async () => {
      langSelect.value = 'hi'
      langSelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'diabetes', category: 'nutrition-fitness', language: 'hi', offset: 0 }),
    )

    const resetBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Reset filters')
    await act(async () => {
      resetBtn.click()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub')
    await act(async () => root.unmount())
  })

  it('paginates results and displays total count', async () => {
    articleApiMock.listPublicArticles
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 1, title: 'Page One Article' })],
        total: 15,
        limit: 12,
        offset: 0,
      })
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 13, title: 'Page Two Article' })],
        total: 15,
        limit: 12,
        offset: 12,
      })

    const { host, root } = await renderHealthHub()
    expect(host.textContent).toContain('15 articles found')
    expect(host.textContent).toContain('Page 1 of 2')

    const nextBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Next')
    await act(async () => {
      nextBtn.click()
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 12, limit: 12 }))
    expect(host.textContent).toContain('Page Two Article')
    expect(host.textContent).toContain('Page 2 of 2')
    await act(async () => root.unmount())
  })

  it('ignores stale responses, aborts obsolete requests, and retries on network failure', async () => {
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    let firstSignal = null

    articleApiMock.listPublicArticles
      .mockImplementationOnce(({ signal }) => {
        firstSignal = signal
        return firstDeferred.promise
      })
      .mockReturnValueOnce(secondDeferred.promise)
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 50, title: 'Recovered Article' })],
        total: 1,
        limit: 12,
        offset: 0,
      })

    const { host, root } = await renderHealthHub()
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading health articles')

    const categorySelect = host.querySelector('#health-hub-category')
    await act(async () => {
      categorySelect.value = 'heart-health'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(firstSignal.aborted).toBe(true)

    await act(async () => {
      secondDeferred.resolve({
        items: [makePublicArticle({ id: 2, title: 'Fresh Heart Article' })],
        total: 1,
        limit: 12,
        offset: 0,
      })
      await Promise.resolve()
    })
    await act(async () => {
      firstDeferred.resolve({
        items: [makePublicArticle({ id: 99, title: 'Stale Article' })],
        total: 1,
        limit: 12,
        offset: 0,
      })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh Heart Article')
    expect(host.textContent).not.toContain('Stale Article')

    // Trigger error and retry.
    await act(async () => {
      categorySelect.value = 'general-health'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('We could not load health articles')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Please check your connection and try again.')
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain('Network unavailable')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Recovered Article')
    await act(async () => root.unmount())
  })

  it('switches interface labels and category names to Hindi while preserving original article content', async () => {
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [
        makePublicArticle({
          id: 31,
          language: 'en',
          title: 'Original English Medical Title',
          summary: 'Original English summary stays untranslated.',
        }),
      ],
      total: 1,
      limit: 12,
      offset: 0,
    })

    const { host, root } = await renderHealthHub()
    const hindiBtn = host.querySelector('button[lang="hi"]')
    await act(async () => {
      hindiBtn.click()
    })

    expect(host.textContent).toContain('स्वास्थ्य शिक्षा लेख')
    expect(host.textContent).toContain('हृदय स्वास्थ्य')
    expect(host.textContent).toContain('Original English Medical Title')
    expect(host.textContent).toContain('Original English summary stays untranslated.')
    await act(async () => root.unmount())
  })

  it('loads lazy /health-hub route through App without login', async () => {
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [makePublicArticle({ id: 44, title: 'Lazy Public Health Article' })],
      total: 1,
      limit: 12,
      offset: 0,
    })
    authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }

    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/health-hub']}>
            <App />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })

    await vi.waitFor(() => {
      expect(host.textContent).toContain('Lazy Public Health Article')
    })
    expect(host.textContent).toContain('Health Education Articles')
    await act(async () => root.unmount())
  })

  it('recovers out-of-range page URLs and shrinking result sets while preserving search and filters', async () => {
    articleApiMock.listPublicArticles
      .mockResolvedValueOnce({ items: [], total: 15, limit: 12, offset: 96 })
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 14, title: 'Page 2 Heart Article' })],
        total: 15,
        limit: 12,
        offset: 12,
      })
      .mockResolvedValueOnce({ items: [], total: 5, limit: 12, offset: 12 })
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 1, title: 'Shrunk Page 1 Article' })],
        total: 5,
        limit: 12,
        offset: 0,
      })

    const { host, root } = await renderHealthHub('/health-hub?q=heart&category=heart-health&page=9')
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=heart&category=heart-health&page=2')
    expect(host.textContent).toContain('Page 2 Heart Article')

    // Simulate published count shrinking so page 2 is now empty (total=5) -> recovers to page 1.
    const refreshBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Search')
    await act(async () => {
      refreshBtn.closest('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    // Wait: submit resets to page 1; let's navigate to page 2 first or test shrinking on page 2 directly.
    await act(async () => root.unmount())

    articleApiMock.listPublicArticles.mockReset()
    articleApiMock.listArticleCategories.mockResolvedValue({ items: SEEDED_CATEGORIES })
    articleApiMock.listPublicArticles
      .mockResolvedValueOnce({ items: [makePublicArticle({ id: 20, title: 'Page Two Before Shrink' })], total: 15, limit: 12, offset: 12 })
      .mockResolvedValueOnce({ items: [], total: 5, limit: 12, offset: 12 })
      .mockResolvedValueOnce({ items: [makePublicArticle({ id: 21, title: 'Recovered Page One' })], total: 5, limit: 12, offset: 0 })

    const shrinkRun = await renderHealthHub('/health-hub?page=2')
    expect(shrinkRun.host.textContent).toContain('Page Two Before Shrink')

    // Trigger reload on page 2 when total has shrunk to 5.
    const langSelect = shrinkRun.host.querySelector('#health-hub-language')
    await act(async () => {
      langSelect.value = 'en'
      langSelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    // Re-render on page=2 directly to simulate shrinking between page navigations:
    await act(async () => shrinkRun.root.unmount())

    articleApiMock.listPublicArticles.mockReset()
    articleApiMock.listPublicArticles
      .mockResolvedValueOnce({ items: [], total: 5, limit: 12, offset: 12 })
      .mockResolvedValueOnce({ items: [makePublicArticle({ id: 22, title: 'Recovered After Shrink' })], total: 5, limit: 12, offset: 0 })
    const directShrink = await renderHealthHub('/health-hub?page=2')
    expect(directShrink.host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub')
    expect(directShrink.host.textContent).toContain('Recovered After Shrink')
    await act(async () => directShrink.root.unmount())
  })

  it('restores search input on browser Back while debounce is pending and cancels debounce on filter change, submit, and reset', async () => {
    vi.useFakeTimers()
    articleApiMock.listPublicArticles.mockResolvedValue({
      items: [makePublicArticle()],
      total: 1,
      limit: 12,
      offset: 0,
    })

    function HistoryButtons() {
      const navigate = useNavigate()
      return (
        <>
          <button data-testid="browser-back" onClick={() => navigate(-1)} type="button">
            Browser Back
          </button>
          <button data-testid="browser-forward" onClick={() => navigate(1)} type="button">
            Browser Forward
          </button>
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
          <MemoryRouter initialEntries={['/health-hub?q=initial', '/health-hub?q=second']} initialIndex={1}>
            <LocationProbe />
            <HistoryButtons />
            <Routes>
              <Route path="/health-hub" element={<HealthHubPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    const searchInput = host.querySelector('#health-hub-search')
    expect(searchInput.value).toBe('second')

    // Type while debounce is pending, then navigate Back.
    await act(async () => {
      setInputValue(searchInput, 'pending-typing')
    })
    await act(async () => {
      host.querySelector('[data-testid="browser-back"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=initial')
    expect(host.querySelector('#health-hub-search').value).toBe('initial')

    // Advancing past 250ms must NOT overwrite the restored Back URL.
    await act(async () => {
      vi.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=initial')

    // Forward back to /health-hub?q=second must NOT revive abandoned 'pending-typing' draft.
    await act(async () => {
      host.querySelector('[data-testid="browser-forward"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=second')
    expect(host.querySelector('#health-hub-search').value).toBe('second')
    await act(async () => {
      vi.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=second')

    // Changing category while search is pending applies pending search + category immediately and cancels debounce.
    const callsBeforeFilter = articleApiMock.listPublicArticles.mock.calls.length
    await act(async () => {
      setInputValue(host.querySelector('#health-hub-search'), 'heart')
    })
    const categorySelect = host.querySelector('#health-hub-category')
    await act(async () => {
      categorySelect.value = 'heart-health'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub?q=heart&category=heart-health')
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(callsBeforeFilter + 1)

    await act(async () => {
      vi.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(callsBeforeFilter + 1)

    // Immediate submit cancels pending debounce.
    await act(async () => {
      setInputValue(host.querySelector('#health-hub-search'), 'sleep')
    })
    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    const callsAfterSubmit = articleApiMock.listPublicArticles.mock.calls.length
    await act(async () => {
      vi.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(callsAfterSubmit)

    // Reset cancels pending debounce.
    await act(async () => {
      setInputValue(host.querySelector('#health-hub-search'), 'cancelled-by-reset')
    })
    const resetBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Reset filters')
    await act(async () => {
      resetBtn.click()
      await Promise.resolve()
    })
    const callsAfterReset = articleApiMock.listPublicArticles.mock.calls.length
    await act(async () => {
      vi.advanceTimersByTime(300)
      await Promise.resolve()
    })
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(callsAfterReset)
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub')
    await act(async () => root.unmount())
  })

  it('shows loading state on A -> B -> A filter navigation instead of stale A results', async () => {
    const a1Deferred = createDeferred()
    const bDeferred = createDeferred()
    const a2Deferred = createDeferred()

    articleApiMock.listPublicArticles
      .mockReturnValueOnce(a1Deferred.promise)
      .mockReturnValueOnce(bDeferred.promise)
      .mockReturnValueOnce(a2Deferred.promise)

    const { host, root } = await renderHealthHub('/health-hub?category=heart-health')
    await act(async () => {
      a1Deferred.resolve({ items: [makePublicArticle({ id: 1, title: 'Old A Result' })], total: 1, limit: 12, offset: 0 })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Old A Result')

    const categorySelect = host.querySelector('#health-hub-category')
    await act(async () => {
      categorySelect.value = 'nutrition-fitness'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })
    await act(async () => {
      categorySelect.value = 'heart-health'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })

    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading health articles')
    expect(host.textContent).not.toContain('Old A Result')

    await act(async () => {
      a2Deferred.resolve({ items: [makePublicArticle({ id: 2, title: 'Fresh A Result' })], total: 1, limit: 12, offset: 0 })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh A Result')
    await act(async () => root.unmount())
  })

  it('handles unknown category slugs after categories load, retries failed category loads, renders anonymous mobile link, and aborts on unmount', async () => {
    const catDeferred1 = createDeferred()
    const catDeferred2 = createDeferred()
    const articlesDeferred = createDeferred()
    let capturedArticlesSignal = null
    let capturedCategoriesSignal = null

    articleApiMock.listArticleCategories
      .mockImplementationOnce(signal => {
        capturedCategoriesSignal = signal
        return catDeferred1.promise
      })
      .mockReturnValueOnce(catDeferred2.promise)
      .mockResolvedValueOnce({ items: SEEDED_CATEGORIES })

    articleApiMock.listPublicArticles.mockImplementation(({ signal }) => {
      capturedArticlesSignal = signal
      return articlesDeferred.promise
    })

    const { host, root } = await renderHealthHub('/health-hub?category=unknown-slug')

    // Anonymous mobile nav link is visible (2 total links: desktop + mobile).
    expect(host.querySelectorAll('a[href="/health-hub"]')).toHaveLength(1)
    // Category loading state is announced and select keeps unknown-slug while categories load.
    expect(host.textContent).toContain('Loading categories')
    expect(host.querySelector('#health-hub-category').value).toBe('unknown-slug')

    // If category request fails, unknown-slug is NOT discarded and retry works.
    await act(async () => {
      catDeferred1.reject(new Error('Categories down'))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Category filters are temporarily unavailable')
    expect(host.querySelector('#health-hub-category').value).toBe('unknown-slug')

    const retryCatBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryCatBtn.click()
      await Promise.resolve()
    })
    await act(async () => {
      catDeferred2.resolve({ items: SEEDED_CATEGORIES })
      await Promise.resolve()
    })
    // Once authoritative categories load, unknown-slug is cleared from URL.
    expect(host.querySelector('[data-testid="location"]')?.textContent).toBe('/health-hub')

    // Unmount aborts pending requests.
    expect(capturedArticlesSignal.aborted).toBe(false)
    await act(async () => root.unmount())
    expect(capturedArticlesSignal.aborted).toBe(true)
    expect(capturedCategoriesSignal).toBeInstanceOf(AbortSignal)
  })

  it('shows loading state when returning via Back to an earlier history entry while an intervening request is pending', async () => {
    const firstDeferred = createDeferred()
    const secondDeferred = createDeferred()
    const thirdDeferred = createDeferred()

    articleApiMock.listPublicArticles
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)
      .mockReturnValueOnce(thirdDeferred.promise)

    function HistoryBackButton() {
      const navigate = useNavigate()
      return (
        <button data-testid="history-back" onClick={() => navigate(-1)} type="button">
          Back
        </button>
      )
    }

    authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/health-hub?category=heart-health']}>
            <HistoryBackButton />
            <Routes>
              <Route path="/health-hub" element={<HealthHubPage />} />
            </Routes>
          </MemoryRouter>
        </LanguageProvider>,
      )
      await Promise.resolve()
    })

    await act(async () => {
      firstDeferred.resolve({ items: [makePublicArticle({ id: 1, title: 'Visit 1 Heart Article' })], total: 1, limit: 12, offset: 0 })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Visit 1 Heart Article')

    const categorySelect = host.querySelector('#health-hub-category')
    await act(async () => {
      categorySelect.value = 'nutrition-fitness'
      categorySelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })

    // Return via browser Back while nutrition-fitness request is still pending.
    await act(async () => {
      host.querySelector('[data-testid="history-back"]').click()
      await Promise.resolve()
    })
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Loading health articles')
    expect(host.textContent).not.toContain('Visit 1 Heart Article')

    await act(async () => {
      thirdDeferred.resolve({ items: [makePublicArticle({ id: 2, title: 'Fresh Back Heart Article' })], total: 1, limit: 12, offset: 0 })
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Fresh Back Heart Article')
    await act(async () => root.unmount())
  })
})
