// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { HomePage } from './HomePage.jsx'

const authState = vi.hoisted(() => ({ value: null }))
const apiMock = vi.hoisted(() => ({
  getHomeDiscovery: vi.fn(),
  listSpecializations: vi.fn(),
  listNotifications: vi.fn(),
}))
const articleApiMock = vi.hoisted(() => ({
  listPublicArticles: vi.fn(),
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

function makePublicArticle(overrides = {}) {
  return {
    id: 1,
    language: 'en',
    title: 'Everyday Heart Health Habits',
    summary: 'Practical daily steps for healthy blood pressure.',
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
    publishedAt: '2026-11-28T09:00:00.000Z',
    updatedAt: '2026-11-28T09:00:00.000Z',
    ...overrides,
  }
}

function LocationProbe() {
  const location = useLocation()
  return (
    <div
      data-return-to={location.state?.returnTo ?? ''}
      data-testid="location"
    >
      {`${location.pathname}${location.search}`}
    </div>
  )
}

async function renderHome() {
  authState.value = { status: 'anonymous', currentUser: null, logout: vi.fn() }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={['/']}>
          <LocationProbe />
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/health-hub" element={<div>Health Hub Listing</div>} />
            <Route path="/health-hub/:id" element={<div>Article Detail</div>} />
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
  window.localStorage.clear()
  apiMock.listNotifications.mockResolvedValue({ unreadCount: 0 })
  apiMock.getHomeDiscovery.mockResolvedValue({
    specializations: [{ id: 1, name: 'General Medicine' }],
  })
  apiMock.listSpecializations.mockResolvedValue({
    items: [{ id: 1, name: 'General Medicine' }],
  })
})

afterEach(() => {
  document.body.replaceChildren()
})

describe('HomePage recent health articles', () => {
  it('requests up to 3 recent public articles without login and renders detail and View all articles links', async () => {
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [
        makePublicArticle({ id: 11, title: 'First Recent Article' }),
        makePublicArticle({
          id: 12,
          title: 'Second Recent Article',
          category: { id: 2, slug: 'nutrition-fitness', nameEn: 'Nutrition & Fitness', nameHi: 'पोषण और फिटनेस' },
        }),
        makePublicArticle({ id: 13, title: 'Third Recent Article' }),
      ],
      total: 3,
      limit: 3,
      offset: 0,
    })

    const { host, root } = await renderHome()

    expect(articleApiMock.listPublicArticles).toHaveBeenCalledWith({
      limit: 3,
      offset: 0,
      signal: expect.any(AbortSignal),
    })

    const section = host.querySelector('#health-articles')
    expect(section).not.toBeNull()
    expect(section.textContent).toContain('Recent health articles')
    expect(section.querySelector('h2')?.id).toBe('recent-health-articles-heading')
    expect(section.querySelectorAll('article h3')).toHaveLength(3)
    expect(section.textContent).toContain('First Recent Article')
    expect(section.textContent).toContain('Second Recent Article')
    expect(section.textContent).toContain('Third Recent Article')
    expect(section.querySelector('a[href="/health-hub"]')?.textContent).toContain('View all articles')
    expect(section.querySelector('a[href="/health-hub/11"]')).not.toBeNull()
    expect(section.querySelector('[role="note"]')?.textContent).toContain('not a substitute for professional medical advice')

    // Navigating from homepage article card preserves /health-hub as returnTo.
    await act(async () => {
      section.querySelector('a[href="/health-hub/11"]').click()
      await Promise.resolve()
    })
    const probe = host.querySelector('[data-testid="location"]')
    expect(probe.textContent).toBe('/health-hub/11')
    expect(probe.getAttribute('data-return-to')).toBe('/health-hub')
    await act(async () => root.unmount())
  })

  it('shows loading state, empty state, and cancels pending article request on unmount', async () => {
    const deferred = createDeferred()
    let capturedSignal = null
    articleApiMock.listPublicArticles.mockImplementationOnce(({ signal }) => {
      capturedSignal = signal
      return deferred.promise
    })

    const loadingRun = await renderHome()
    const section = loadingRun.host.querySelector('#health-articles')
    expect(section.querySelector('[role="status"]')?.textContent).toContain('Loading health articles')
    expect(section.querySelector('a[href="/health-hub"]')).not.toBeNull()
    expect(capturedSignal.aborted).toBe(false)

    await act(async () => loadingRun.root.unmount())
    expect(capturedSignal.aborted).toBe(true)

    articleApiMock.listPublicArticles.mockResolvedValueOnce({ items: [], total: 0, limit: 3, offset: 0 })
    const emptyRun = await renderHome()
    expect(emptyRun.host.querySelector('#health-articles').textContent).toContain('Published health education articles will appear here soon.')
    expect(emptyRun.host.querySelector('#health-articles a[href="/health-hub"]')).not.toBeNull()
    await act(async () => emptyRun.root.unmount())
  })

  it('isolates article API failure from the rest of the homepage and supports retry', async () => {
    articleApiMock.listPublicArticles
      .mockRejectedValueOnce(new Error('Articles service unavailable'))
      .mockResolvedValueOnce({
        items: [makePublicArticle({ id: 21, title: 'Recovered Home Article' })],
        total: 1,
        limit: 3,
        offset: 0,
      })

    const { host, root } = await renderHome()
    const section = host.querySelector('#health-articles')
    expect(section.querySelector('[role="alert"]')?.textContent).toContain('We could not load health articles')
    expect(section.querySelector('[role="alert"]')?.textContent).not.toContain('Articles service unavailable')
    expect(section.querySelector('a[href="/health-hub"]')).not.toBeNull()

    // Rest of the homepage (hero, specializations, doctor search) remains unaffected.
    expect(host.querySelector('#home-hero-heading')).not.toBeNull()
    expect(host.textContent).toContain('General Medicine')

    const retryBtn = [...section.querySelectorAll('button')].find(btn => btn.textContent === 'Try again')
    await act(async () => {
      retryBtn.click()
      await Promise.resolve()
    })
    expect(section.textContent).toContain('Recovered Home Article')
    await act(async () => root.unmount())
  })

  it('switches interface labels to Hindi without refetching and preserves original article content', async () => {
    articleApiMock.listPublicArticles.mockResolvedValueOnce({
      items: [
        makePublicArticle({
          id: 31,
          language: 'en',
          title: 'Original English Home Title',
          summary: 'Original English summary stays unchanged.',
        }),
      ],
      total: 1,
      limit: 3,
      offset: 0,
    })

    const { host, root } = await renderHome()
    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(1)

    await act(async () => {
      host.querySelector('button[lang="hi"]').click()
    })

    expect(articleApiMock.listPublicArticles).toHaveBeenCalledTimes(1)
    const section = host.querySelector('#health-articles')
    expect(section.textContent).toContain('ताज़ा स्वास्थ्य लेख')
    expect(section.textContent).toContain('सभी लेख देखें')
    expect(section.textContent).toContain('हृदय स्वास्थ्य')
    expect(section.textContent).toContain('Original English Home Title')
    expect(section.textContent).toContain('Original English summary stays unchanged.')
    await act(async () => root.unmount())
  })
})
