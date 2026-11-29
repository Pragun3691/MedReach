// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { PublicArticleDetailPage } from '../pages/PublicArticleDetailPage.jsx'
import { AdminArticleReviewPanel } from './AdminArticleReviewPanel.jsx'
import { PublicArticleCard } from './PublicArticleCard.jsx'
import { RecentHealthArticlesSection } from './RecentHealthArticlesSection.jsx'

const authState = vi.hoisted(() => ({ value: { status: 'anonymous', currentUser: null, logout: vi.fn() } }))
const apiMock = vi.hoisted(() => ({ listNotifications: vi.fn() }))
const articleApiMock = vi.hoisted(() => ({
  listPublicArticles: vi.fn(),
  getPublicArticle: vi.fn(),
  getAdminArticle: vi.fn(),
  approveAdminArticle: vi.fn(),
  rejectAdminArticle: vi.fn(),
  archiveAdminArticle: vi.fn(),
  listAdminArticleRevisions: vi.fn(),
  listAdminArticleModerationEvents: vi.fn(),
  getPublicArticleCoverUrl: vi.fn(id => `/api/articles/${encodeURIComponent(id)}/cover`),
  getAdminArticleCoverUrl: vi.fn((id, { revisionNumber } = {}) => (
    revisionNumber
      ? `/api/admin/articles/${encodeURIComponent(id)}/cover?revisionNumber=${revisionNumber}`
      : `/api/admin/articles/${encodeURIComponent(id)}/cover`
  )),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => authState.value }))
vi.mock('../lib/api.js', () => apiMock)
vi.mock('../lib/articleApi.js', () => articleApiMock)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function makePublicArticle(overrides = {}) {
  return {
    id: 11,
    language: 'en',
    title: 'Managing Blood Pressure',
    summary: 'Daily habits for healthy blood pressure.',
    bodyMarkdown: 'Regular brisk walking and balanced meals support cardiovascular health over time.',
    hasCoverImage: true,
    coverImageAlt: 'Doctor checking blood pressure cuff',
    category: { id: 4, slug: 'heart-health', nameEn: 'Heart Health', nameHi: 'हृदय स्वास्थ्य' },
    author: {
      id: 7,
      fullName: 'Dr. Aditi Sharma',
      qualification: 'MBBS, MD',
      specializations: [{ id: 1, name: 'Cardiology' }],
    },
    publishedAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    publishedRevisionNumber: 1,
    ...overrides,
  }
}

async function renderWithLanguage(element, { initialPath = '/', initialLang = 'en' } = {}) {
  window.localStorage.setItem('medreach.language', initialLang)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          {element}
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
  window.localStorage.clear()
  document.body.replaceChildren()
})

describe('Public and Admin Article Cover Display (Phase D)', () => {
  it('renders public card cover images, category placeholders, error fallback, identity reset, and Hindi UI without translating doctor alt text', async () => {
    const t = (key, vars) => {
      if (key === 'healthHub.publishedOn') return `Published ${vars.date}`
      if (key === 'healthHub.readArticle') return 'Read article'
      if (key === 'healthHub.articleLanguageEn') return 'English'
      if (key === 'healthHub.articleLanguageHi') return 'Hindi'
      return key
    }

    const withCover = makePublicArticle({ id: 11, hasCoverImage: true })
    const { host, root } = await renderWithLanguage(
      <PublicArticleCard article={withCover} interfaceLanguage="hi" t={t} />,
      { initialLang: 'hi' },
    )

    const img = host.querySelector('[data-testid="public-card-cover-image"]')
    expect(img).not.toBeNull()
    expect(img.getAttribute('src')).toBe('/api/articles/11/cover')
    expect(img.getAttribute('loading')).toBe('lazy')
    expect(img.getAttribute('alt')).toBe('Doctor checking blood pressure cuff')
    expect(host.textContent).toContain('हृदय स्वास्थ्य')
    expect(host.querySelector('a')?.getAttribute('href')).toBe('/health-hub/11')

    // Image error falls back to category placeholder.
    await act(async () => {
      img.dispatchEvent(new Event('error'))
    })
    expect(host.querySelector('[data-testid="public-card-cover-image"]')).toBeNull()
    expect(host.textContent).toContain('हृदय स्वास्थ्य')

    // Changing article identity resets error state cleanly.
    const nextArticle = makePublicArticle({ id: 12, hasCoverImage: true, coverImageAlt: 'Second cover alt' })
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/']}>
            <PublicArticleCard article={nextArticle} interfaceLanguage="hi" t={t} />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    const nextImg = host.querySelector('[data-testid="public-card-cover-image"]')
    expect(nextImg).not.toBeNull()
    expect(nextImg.getAttribute('src')).toBe('/api/articles/12/cover')
    expect(nextImg.getAttribute('alt')).toBe('Second cover alt')

    // Returning from B back to A permits a fresh image-loading attempt.
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/']}>
            <PublicArticleCard article={withCover} interfaceLanguage="hi" t={t} />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    const returnedImg = host.querySelector('[data-testid="public-card-cover-image"]')
    expect(returnedImg).not.toBeNull()
    expect(returnedImg.getAttribute('src')).toBe('/api/articles/11/cover')

    // Changing updatedAt/version refreshes the rendered <img> instance even when the endpoint URL is unchanged.
    const refreshedArticle = makePublicArticle({
      id: 11,
      hasCoverImage: true,
      updatedAt: '2026-11-29T12:00:00.000Z',
    })
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/']}>
            <PublicArticleCard article={refreshedArticle} interfaceLanguage="hi" t={t} />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    const refreshedImg = host.querySelector('[data-testid="public-card-cover-image"]')
    expect(refreshedImg).not.toBeNull()
    expect(refreshedImg).not.toBe(returnedImg)

    // Article without cover renders category placeholder only.
    const noCover = makePublicArticle({ id: 13, hasCoverImage: false })
    await act(async () => {
      root.render(
        <LanguageProvider>
          <MemoryRouter initialEntries={['/']}>
            <PublicArticleCard article={noCover} interfaceLanguage="en" t={t} />
          </MemoryRouter>
        </LanguageProvider>,
      )
    })
    expect(host.querySelector('[data-testid="public-card-cover-image"]')).toBeNull()
    expect(host.textContent).toContain('Heart Health')
    await act(async () => root.unmount())
  })

  it('inherits cover support on the homepage via RecentHealthArticlesSection and PublicArticleCard', async () => {
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [
        makePublicArticle({ id: 101, hasCoverImage: true, coverImageAlt: 'Homepage cover' }),
        makePublicArticle({ id: 102, hasCoverImage: false }),
      ],
      total: 2,
      limit: 3,
      offset: 0,
    })

    const { host, root } = await renderWithLanguage(<RecentHealthArticlesSection />)
    const imgs = host.querySelectorAll('[data-testid="public-card-cover-image"]')
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute('src')).toBe('/api/articles/101/cover')
    expect(imgs[0].getAttribute('alt')).toBe('Homepage cover')
    expect(host.querySelector('h3 a')?.getAttribute('href')).toBe('/health-hub/101')
    await act(async () => root.unmount())
  })

  it('renders cover image and error fallback on PublicArticleDetailPage while preserving reading layout and navigation', async () => {
    articleApiMock.getPublicArticle.mockResolvedValueOnce({
      article: makePublicArticle({ id: 21, hasCoverImage: true, coverImageAlt: 'Detail cover alt' }),
    })

    const { host, root } = await renderWithLanguage(
      <Routes>
        <Route path="/health-hub/:id" element={<PublicArticleDetailPage />} />
      </Routes>,
      { initialPath: '/health-hub/21' },
    )

    const detailImg = host.querySelector('[data-testid="public-detail-cover-image"]')
    expect(detailImg).not.toBeNull()
    expect(detailImg.getAttribute('src')).toBe('/api/articles/21/cover')
    expect(detailImg.getAttribute('alt')).toBe('Detail cover alt')
    expect(host.querySelector('[data-testid="public-article-body"]')?.textContent).toContain('Regular brisk walking')
    expect(host.querySelector('a[href="/doctors/7"]')).not.toBeNull()
    expect(host.querySelector('a[href="/health-hub"]')).not.toBeNull()

    // Error falls back to category banner without breaking article body.
    await act(async () => {
      detailImg.dispatchEvent(new Event('error'))
    })
    expect(host.querySelector('[data-testid="public-detail-cover-image"]')).toBeNull()
    expect(host.querySelector('[data-testid="public-article-body"]')?.textContent).toContain('Regular brisk walking')
    await act(async () => root.unmount())
  })

  it('displays admin current cover and lazy historical revision covers without falling back to current cover', async () => {
    articleApiMock.getAdminArticle.mockResolvedValueOnce({
      article: {
        id: 31,
        status: 'published',
        version: 4,
        title: 'Admin Reviewed Article',
        summary: 'Summary',
        bodyMarkdown: 'Clinical guidance content.',
        language: 'en',
        category: { id: 1, slug: 'general-health', nameEn: 'General Health', nameHi: 'सामान्य स्वास्थ्य' },
        author: { fullName: 'Dr. Admin Test', qualification: 'MBBS', isEnabled: true, verificationStatus: 'approved' },
        hasCoverImage: true,
        coverImageMime: 'image/png',
        coverImageSizeBytes: 2048,
        coverImageAlt: 'Current admin alt',
        updatedAt: '2026-11-28T10:00:00.000Z',
      },
    })
    articleApiMock.listAdminArticleRevisions.mockResolvedValueOnce({
      revisions: [
        {
          id: 2,
          revisionNumber: 2,
          articleVersion: 4,
          changeType: 'published_edit',
          createdByName: 'Dr. Admin Test',
          createdAt: '2026-11-28T10:00:00.000Z',
          category: { id: 1, nameEn: 'General Health' },
          language: 'en',
          title: 'Revision 2 Title',
          summary: 'Rev 2 summary',
          bodyMarkdown: 'Rev 2 markdown',
          hasCoverImage: true,
          coverImageMime: 'image/webp',
          coverImageSizeBytes: 1536,
          coverImageAlt: 'Historical rev 2 alt',
        },
      ],
    })

    const { host, root } = await renderWithLanguage(
      <AdminArticleReviewPanel articleId={31} />,
    )

    // Current cover shown with metadata, no storage keys.
    const currentImg = host.querySelector('[data-testid="admin-current-cover-image"]')
    expect(currentImg).not.toBeNull()
    expect(currentImg.getAttribute('src')).toBe('/api/admin/articles/31/cover')
    expect(currentImg.getAttribute('alt')).toBe('Current admin alt')
    expect(host.textContent).toContain('image/png')
    expect(host.textContent).toContain('2.0 KB')

    // Missing current object falls back gracefully.
    await act(async () => {
      currentImg.dispatchEvent(new Event('error'))
    })
    expect(host.querySelector('[data-testid="admin-current-cover-fallback"]')?.textContent).toContain(
      'Cover image could not be loaded.',
    )

    // Historical revision cover is NOT loaded until Revision history is opened and revision is selected.
    expect(host.querySelector('[data-testid="historical-revision-cover-image"]')).toBeNull()
    const historyBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Revision history'))
    await act(async () => {
      historyBtn.click()
      await Promise.resolve()
    })
    const revBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent.includes('Revision #2'))
    await act(async () => {
      revBtn.click()
    })

    const histImg = host.querySelector('[data-testid="historical-revision-cover-image"]')
    expect(histImg).not.toBeNull()
    expect(histImg.getAttribute('src')).toBe('/api/admin/articles/31/cover?revisionNumber=2')
    expect(histImg.getAttribute('alt')).toBe('Historical rev 2 alt')
    expect(host.querySelector('[data-testid="historical-revision-cover"]')?.textContent).toContain('image/webp')

    // Historical image failure never falls back to current article cover URL.
    await act(async () => {
      histImg.dispatchEvent(new Event('error'))
    })
    expect(host.querySelector('[data-testid="historical-revision-cover-image"]')).toBeNull()
    expect(host.querySelector('[data-testid="historical-revision-cover-fallback"]')?.textContent).toContain(
      'Historical cover image could not be loaded.',
    )
    await act(async () => root.unmount())
  })
})
