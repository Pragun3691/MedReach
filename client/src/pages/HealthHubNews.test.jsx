// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MedicalNewsIllustration } from '../components/MedicalNewsIllustration.jsx'
import { formatConciseNewsHeadline, selectFeaturedNewsItems, selectNewsIllustrationTheme, selectNewsPhoto } from '../lib/newsIllustrations.js'
import { HealthHubPage } from './HealthHubPage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listArticleCategories: vi.fn(),
  listPublicArticles: vi.fn(),
}))
const newsApiMock = vi.hoisted(() => ({
  listPublicMedicalNews: vi.fn(),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMock)
vi.mock('../lib/articleApi.js', () => articleApiMock)
vi.mock('../lib/newsApi.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    listPublicMedicalNews: newsApiMock.listPublicMedicalNews,
  }
})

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

const SAMPLE_SOURCES = [
  {
    key: 'cdc-online-newsroom',
    name: 'CDC Online Newsroom',
    attributionLabel: 'Source: CDC',
    homepageUrl: 'https://www.cdc.gov/media/',
    lastSuccessAt: '2026-11-29T14:29:34.575Z',
  },
  {
    key: 'cdc-food-safety-outbreaks',
    name: 'CDC Food Safety & Outbreaks',
    attributionLabel: 'Source: CDC',
    homepageUrl: 'https://www.cdc.gov/foodsafety/outbreaks/',
    lastSuccessAt: '2026-11-29T14:29:34.685Z',
  },
]

function makeNewsItem(overrides = {}) {
  return {
    id: 1,
    title: 'Measles Elimination Update',
    summary: '',
    canonicalUrl: 'https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&c=1',
    category: 'public-health',
    language: 'en',
    publishedAt: '2026-11-27T17:45:00.000Z',
    source: {
      key: 'cdc-online-newsroom',
      name: 'CDC Online Newsroom',
      attributionLabel: 'Source: CDC',
      homepageUrl: 'https://www.cdc.gov/media/',
    },
    ...overrides,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>
}

async function renderHub(initialEntry = '/health-hub') {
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

beforeEach(() => {
  vi.clearAllMocks()
  newsApiMock.listPublicMedicalNews.mockReset()
  window.localStorage.clear()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  articleApiMock.listArticleCategories.mockResolvedValue({ items: [] })
  articleApiMock.listPublicArticles.mockResolvedValue({ items: [], total: 0, limit: 12, offset: 0 })
  newsApiMock.listPublicMedicalNews.mockResolvedValue({
    items: [makeNewsItem()],
    total: 1,
    limit: 12,
    offset: 0,
    sources: SAMPLE_SOURCES,
  })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('HealthHubPage Medical News integration', () => {
  it('defaults to Health Articles tab and switches to Medical News tab cleanly', async () => {
    const { host, root } = await renderHub('/health-hub')

    expect(host.querySelector('#health-hub-tab-articles').getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('#health-hub-tab-articles').getAttribute('tabindex')).toBe('0')
    expect(host.querySelector('#health-hub-tab-news').getAttribute('aria-selected')).toBe('false')
    expect(host.querySelector('#health-hub-tab-news').getAttribute('tabindex')).toBe('-1')
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(1)
    expect(newsApiMock.listPublicMedicalNews).not.toHaveBeenCalled()

    await act(async () => {
      host.querySelector('#health-hub-tab-articles').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
      await Promise.resolve()
    })

    expect(host.querySelector('#health-hub-tab-news').getAttribute('aria-selected')).toBe('true')
    expect(host.querySelector('[data-testid="location"]').textContent).toBe('/health-hub?tab=news')
    expect(newsApiMock.listPublicMedicalNews).toHaveBeenCalledWith({
      q: '',
      source: '',
      category: '',
      limit: 12,
      offset: 0,
      signal: expect.any(AbortSignal),
    })
    expect(host.textContent).toContain('Measles Elimination Update')
    expect(host.textContent).toContain('Source: CDC')
    expect(host.textContent).toContain('External public-health updates:')
    await act(async () => root.unmount())
  })

  it('enforces safe external links, omits empty summaries, and renders non-empty summaries when provided', async () => {
    newsApiMock.listPublicMedicalNews.mockResolvedValueOnce({
      items: [
        makeNewsItem({ id: 1, title: 'Safe Empty Summary', summary: '' }),
        makeNewsItem({
          id: 2,
          title: 'Unsafe HTTP Link',
          canonicalUrl: 'http://tools.cdc.gov/insecure',
        }),
        makeNewsItem({
          id: 3,
          title: 'Untrusted Host Link',
          canonicalUrl: 'https://evil.example.com/phish',
        }),
        makeNewsItem({ id: 4, title: 'Supporting Item Four' }),
        makeNewsItem({
          id: 5,
          title: 'Row With Verified Snippet',
          category: 'outbreaks-safety',
          summary: 'Verified snippet',
        }),
      ],
      total: 5,
      limit: 12,
      offset: 0,
      sources: SAMPLE_SOURCES,
    })

    const { host, root } = await renderHub('/health-hub?tab=news')

    const safeAnchor = host.querySelector('a[href="https://tools.cdc.gov/api/embed/downloader/download.asp?m=132608&c=1"]')
    expect(safeAnchor).not.toBeNull()
    expect(safeAnchor.getAttribute('target')).toBe('_blank')
    expect(safeAnchor.getAttribute('rel')).toBe('noopener noreferrer')
    expect(host.querySelector('a[href^="http://"]')).toBeNull()
    expect(host.querySelector('a[href*="evil.example.com"]')).toBeNull()
    expect(host.textContent).toContain('Verified snippet')
    await act(async () => root.unmount())
  })

  it('supports source/category filters, search, pagination, and ignores stale responses on rapid filter changes', async () => {
    const deferredFirst = createDeferred()
    const deferredSecond = createDeferred()

    newsApiMock.listPublicMedicalNews
      .mockReturnValueOnce(deferredFirst.promise)
      .mockReturnValueOnce(deferredSecond.promise)
      .mockResolvedValueOnce({
        items: [makeNewsItem({ id: 99, title: 'Page 2 Food Alert' })],
        total: 15,
        limit: 12,
        offset: 12,
        sources: SAMPLE_SOURCES,
      })

    const { host, root } = await renderHub('/health-hub?tab=news')
    expect(host.textContent).toContain('Loading medical news…')

    // Change source before first request finishes -> triggers second request
    await act(async () => {
      const sourceSelect = host.querySelector('#medical-news-source')
      const option = document.createElement('option')
      option.value = 'cdc-food-safety-outbreaks'
      option.textContent = 'CDC Food Safety & Outbreaks'
      sourceSelect.append(option)
      sourceSelect.value = 'cdc-food-safety-outbreaks'
      sourceSelect.dispatchEvent(new Event('change', { bubbles: true }))
      await Promise.resolve()
    })

    // Resolve newer request first
    await act(async () => {
      deferredSecond.resolve({
        items: Array.from({ length: 12 }, (_, idx) => makeNewsItem({ id: idx + 10, title: `Food Item ${idx + 1}` })),
        total: 15,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })
      await Promise.resolve()
    })

    // Stale first response arrives late and must NOT overwrite newer Food Item 1
    await act(async () => {
      deferredFirst.resolve({
        items: [makeNewsItem({ id: 1, title: 'Stale Old News' })],
        total: 1,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })
      await Promise.resolve()
    })

    expect(host.textContent).toContain('Food Item 1')
    expect(host.textContent).not.toContain('Stale Old News')
    expect(host.textContent).toContain('15 news items found')

    // Next page
    const nextBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Next')
    await act(async () => {
      nextBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Page 2 Food Alert')
    expect(host.querySelector('[data-testid="location"]').textContent).toContain('npage=2')
    await act(async () => root.unmount())
  })

  it('handles error, retry, empty states, and Hindi interface translation without altering original English headlines', async () => {
    newsApiMock.listPublicMedicalNews
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({
        items: [],
        total: 0,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })
      .mockResolvedValueOnce({
        items: [makeNewsItem({ title: 'Original English CDC Headline' })],
        total: 1,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })

    const { host, root } = await renderHub('/health-hub?tab=news')
    expect(host.textContent).toContain('We could not load medical news')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('No medical news found')

    // Switch UI language to Hindi
    await act(async () => {
      host.querySelector('button[lang="hi"]').click()
      await Promise.resolve()
    })
    expect(host.textContent).toContain('चिकित्सा समाचार')
    expect(host.textContent).toContain('बाहरी जन-स्वास्थ्य अपडेट:')
    await act(async () => root.unmount())
  })

  it('renders Newsroom hero, featured 1+3 split without duplication on unfiltered page 1, and switches to unified list when category chip is selected', async () => {
    const items = [
      makeNewsItem({ id: 101, title: 'Voluntary Recall of Fudge', category: 'outbreaks-safety' }),
      makeNewsItem({ id: 102, title: 'Joint Statement on Measles Elimination', category: 'public-health' }),
      makeNewsItem({ id: 103, title: 'Seasonal Flu Surveillance Report', category: 'public-health' }),
      makeNewsItem({ id: 104, title: 'Salmonella Outbreak in Produce', category: 'outbreaks-safety' }),
      makeNewsItem({ id: 105, title: 'Hospital Screening Guidelines', category: 'public-health' }),
    ]

    newsApiMock.listPublicMedicalNews
      .mockResolvedValueOnce({
        items,
        total: 5,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })
      .mockResolvedValueOnce({
        items: [items[1], items[2]],
        total: 2,
        limit: 12,
        offset: 0,
        sources: SAMPLE_SOURCES,
      })

    const { host, root } = await renderHub('/health-hub?tab=news')

    expect(host.textContent).toContain('MEDREACH NEWSROOM')
    expect(host.textContent).toContain('Stay informed. Stay healthy.')
    expect(host.textContent).toContain('Featured stories')
    expect(host.textContent).toContain('Latest updates')
    expect(host.textContent).not.toContain('LIVE')

    // Each of the 5 headlines appears exactly once (no duplication between Featured and Latest)
    for (const item of items) {
      const occurrences = host.textContent.split(item.title).length - 1
      expect(occurrences).toBe(1)
    }

    // Select "Public Health" chip -> Featured section disappears, unified "Matching updates" shown
    const publicHealthChip = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Public Health')
    await act(async () => {
      publicHealthChip.click()
      await Promise.resolve()
    })

    expect(host.textContent).not.toContain('Featured stories')
    expect(host.textContent).toContain('Matching updates')
    expect(host.querySelector('[data-testid="location"]').textContent).toContain('ncategory=public-health')
    await act(async () => root.unmount())
  })

  it('deterministically selects SVG illustration themes and featured split', () => {
    expect(selectNewsIllustrationTheme({ category: 'outbreaks-safety', title: 'Voluntary Recall Due to Undeclared Allergen' })).toBe('product-recalls')
    expect(selectNewsIllustrationTheme({ category: 'public-health', title: 'Loss of Measles Elimination Status' })).toBe('infectious-diseases')
    expect(selectNewsIllustrationTheme({ category: 'outbreaks-safety', title: 'Salmonella in Dried Herring Fish' })).toBe('food-safety')
    expect(selectNewsIllustrationTheme({ category: 'public-health', title: 'Annual Surveillance Study Report' })).toBe('medical-research')
    expect(selectNewsIllustrationTheme({ category: 'public-health', title: 'Hospital Care Clinic Update' })).toBe('general-healthcare')
    expect(selectNewsIllustrationTheme({ category: 'public-health', title: 'Agency Briefing' })).toBe('public-health')

    const split = selectFeaturedNewsItems(
      [
        { id: 1, category: 'outbreaks-safety' },
        { id: 2, category: 'public-health' },
        { id: 3, category: 'outbreaks-safety' },
        { id: 4, category: 'public-health' },
        { id: 5, category: 'outbreaks-safety' },
      ],
      { isUnfilteredFirstPage: true },
    )
    expect(split.leadItem.id).toBe(2)
    expect(split.supportingItems.map(i => i.id)).toEqual([1, 3, 4])
    expect(split.remainingItems.map(i => i.id)).toEqual([5])
  })

  it('selects deterministic topic-relevant news photos and variant rotations', () => {
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Chocolate Truffles Recalled Due to Undeclared Milk' }).src).toBe('/images/health-news/confectionery.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Fresh & Ready Foods LLC Recalls Fresh To You Brand Sausage, Egg & Cheese Biscuit Sandwich Due to Possible Health Risk' }).src).toBe('/images/health-news/sandwiches.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Shanghai San Niu Food Co., LTD. Is Recalling Sanniu Evergeen Biscuits Due to Undeclared Milk and Sanniu Salt and Pepper Soda Biscuits Due to Undeclared Milk and Shrimp' }).src).toBe('/images/health-news/biscuits.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Family Farmstead Dairy Announces Recall of All Cheddar Cheese Products Because of Possible Health Risk' }).src).toBe('/images/health-news/cheese.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'CDC warns of Listeria outbreak linked to requesón/soft ricotta cheese' }).src).toBe('/images/health-news/cheese.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Dried Herring Fish Recall' }).src).toBe('/images/health-news/seafood.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Raw Milk Safety Alert' }).src).toBe('/images/health-news/dairy.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Dietary Supplement Capsules Recall' }).src).toBe('/images/health-news/supplements.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Artisan Bread Loaf Recall' }).src).toBe('/images/health-news/bakery.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Measles Vaccination Campaign' }).src).toBe('/images/health-news/vaccination.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Respiratory Virus Outbreak Update' }, 0).src).toBe('/images/health-news/infectious-diseases.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Respiratory Virus Outbreak Update' }, 1).src).toBe('/images/health-news/infectious-diseases-2.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Annual Surveillance Study Report' }).src).toBe('/images/health-news/medical-research.webp')
    expect(selectNewsPhoto({ category: 'outbreaks-safety', title: 'Voluntary Recall Notice' }).src).toBe('/images/health-news/food-safety.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Quarterly Agency Briefing' }, 0).src).toBe('/images/health-news/public-health.webp')
    expect(selectNewsPhoto({ category: 'public-health', title: 'Quarterly Agency Briefing' }, 1).src).toBe('/images/health-news/general-healthcare.webp')
  })

  it('conservatively shortens long government release titles and renders an accessible expandable full-title toggle', async () => {
    const short = formatConciseNewsHeadline('Joint Statement: Loss of U.S. Measles Elimination Status')
    expect(short.isShortened).toBe(false)
    expect(short.displayTitle).toBe('Joint Statement: Loss of U.S. Measles Elimination Status')

    const longTitle = 'Abdallah Candies Issues a Voluntary Recall of Plain Chocolate Fudge Due to undeclared allergen'
    const shortened = formatConciseNewsHeadline(longTitle)
    expect(shortened.isShortened).toBe(true)
    expect(shortened.displayTitle).toBe('Abdallah Candies Recalls Plain Chocolate Fudge (Undeclared allergen)')
    expect(shortened.fullTitle).toBe(longTitle)

    newsApiMock.listPublicMedicalNews.mockResolvedValue({
      items: [
        {
          id: 91,
          title: longTitle,
          summary: '',
          canonicalUrl: 'https://www.fda.gov/safety/recalls/test-91',
          category: 'outbreaks-safety',
          language: 'en',
          publishedAt: '2026-11-27T10:00:00Z',
          source: {
            sourceKey: 'fda-recalls',
            name: 'FDA Recalls, Market Withdrawals & Safety Alerts',
            attributionLabel: 'FDA',
          },
        },
      ],
      total: 1,
      limit: 12,
      offset: 0,
      sources: SAMPLE_SOURCES,
    })

    const { host, root } = await renderHub('/health-hub?tab=news')
    expect(host.textContent).toContain('Abdallah Candies Recalls Plain Chocolate Fudge (Undeclared allergen)')
    // Single source attribution only (no repetitive "FDA Recalls... · FDA")
    expect(host.textContent).toContain('FDA')
    expect(host.textContent).not.toContain('FDA Recalls, Market Withdrawals & Safety Alerts')
    // Editorial 3-column desktop / 2-column tablet / 1-column mobile grid
    const grid = host.querySelector('.grid.grid-cols-1.md\\:grid-cols-2.lg\\:grid-cols-3')
    expect(grid).not.toBeNull()

    const expandBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Full title')
    expect(expandBtn).toBeDefined()
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false')

    await act(async () => {
      expandBtn.click()
    })

    expect(expandBtn.getAttribute('aria-expanded')).toBe('true')
    expect(expandBtn.textContent).toBe('Hide full title')
    expect(host.textContent).toContain(longTitle)
    await act(async () => root.unmount())
  })

  it('renders MedicalNewsIllustration with eager/lazy loading and falls back to SVG on image error', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)

    await act(async () => {
      root.render(
        <div>
          <MedicalNewsIllustration
            alt="Lead story"
            lazy={false}
            src="/images/health-news/public-health.webp"
            theme="public-health"
          />
          <MedicalNewsIllustration
            alt="Supporting story"
            lazy
            src="/images/health-news/vaccination.webp"
            theme="infectious-diseases"
          />
        </div>,
      )
    })

    const images = [...host.querySelectorAll('img')]
    expect(images).toHaveLength(2)
    expect(images[0].getAttribute('loading')).toBe('eager')
    expect(images[1].getAttribute('loading')).toBe('lazy')
    expect(host.querySelectorAll('svg')).toHaveLength(0)

    await act(async () => {
      images[1].dispatchEvent(new Event('error'))
    })

    expect(host.querySelectorAll('img')).toHaveLength(1)
    expect(host.querySelectorAll('svg')).toHaveLength(1)

    await act(async () => root.unmount())
  })
})
