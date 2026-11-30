import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { formatNewsCategoryLabel, listPublicMedicalNews } from '../lib/newsApi.js'
import { selectFeaturedNewsItems } from '../lib/newsIllustrations.js'
import { MedicalNewsCard } from './MedicalNewsCard.jsx'
import { NewsroomHeroIllustration } from './MedicalNewsIllustration.jsx'

const NEWS_PAGE_LIMIT = 12
const MAX_QUERY_LENGTH = 120
const MAX_OFFSET = 1_000_000
const SEARCH_DEBOUNCE_MS = 250

const KNOWN_NEWS_CATEGORIES = ['public-health', 'outbreaks-safety']

function sanitizeQuery(raw) {
  if (typeof raw !== 'string') return ''
  return raw.trim().slice(0, MAX_QUERY_LENGTH)
}

function sanitizeSlug(raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmed) ? trimmed : ''
}

function sanitizePage(raw) {
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw.trim())) return 1
  const parsed = Number(raw.trim())
  const maxPage = Math.floor(MAX_OFFSET / NEWS_PAGE_LIMIT) + 1
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 1
  return Math.min(parsed, maxPage)
}

function buildNewsSearchParams({ q, source, category, page }) {
  const next = new URLSearchParams()
  next.set('tab', 'news')
  if (q) next.set('nq', q)
  if (source) next.set('nsource', source)
  if (category) next.set('ncategory', category)
  if (page > 1) next.set('npage', String(page))
  return next
}

function formatLatestSyncIst(sources, interfaceLanguage) {
  const timestamps = (sources ?? [])
    .map(s => (s.lastSuccessAt ? new Date(s.lastSuccessAt).getTime() : NaN))
    .filter(ms => Number.isFinite(ms))
  if (timestamps.length === 0) return null
  const latest = new Date(Math.max(...timestamps))
  return new Intl.DateTimeFormat(interfaceLanguage === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  }).format(latest)
}

export function MedicalNewsSection({ interfaceLanguage, t }) {
  const [searchParams, setSearchParams] = useSearchParams()

  const activeQuery = sanitizeQuery(searchParams.get('nq'))
  const activeSource = sanitizeSlug(searchParams.get('nsource'))
  const activeCategory = sanitizeSlug(searchParams.get('ncategory'))
  const activePage = sanitizePage(searchParams.get('npage'))

  const [draftQuery, setDraftQuery] = useState(null)
  const searchInput = draftQuery ?? activeQuery
  const [reloadToken, setReloadToken] = useState(0)

  const offset = (activePage - 1) * NEWS_PAGE_LIMIT
  const requestKey = `${activeQuery}\0${activeSource}\0${activeCategory}\0${offset}\0${reloadToken}`

  const [newsState, setNewsState] = useState({
    key: null,
    items: [],
    total: 0,
    sources: [],
    error: null,
  })

  const isMountedRef = useRef(true)
  const activeRequestIdRef = useRef(0)
  const debounceTimerRef = useRef(null)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      window.clearTimeout(debounceTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (draftQuery === null) return undefined
    const normalizedDraft = sanitizeQuery(draftQuery)
    if (normalizedDraft === activeQuery) return undefined

    window.clearTimeout(debounceTimerRef.current)
    debounceTimerRef.current = window.setTimeout(() => {
      setDraftQuery(null)
      setSearchParams(
        buildNewsSearchParams({
          q: normalizedDraft,
          source: activeSource,
          category: activeCategory,
          page: 1,
        }),
        { replace: true },
      )
    }, SEARCH_DEBOUNCE_MS)

    return () => window.clearTimeout(debounceTimerRef.current)
  }, [activeCategory, activeQuery, activeSource, draftQuery, setSearchParams])

  useEffect(() => {
    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetKey = requestKey

    listPublicMedicalNews({
      q: activeQuery,
      source: activeSource,
      category: activeCategory,
      limit: NEWS_PAGE_LIMIT,
      offset,
      signal: controller.signal,
    })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setNewsState({
          key: targetKey,
          items: data.items ?? [],
          total: Number(data.total ?? 0),
          sources: data.sources ?? [],
          error: null,
        })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setNewsState({
          key: targetKey,
          items: [],
          total: 0,
          sources: [],
          error: err,
        })
      })

    return () => controller.abort()
  }, [activeCategory, activeQuery, activeSource, offset, reloadToken, requestKey])

  const loading = newsState.key !== requestKey
  const error = newsState.key === requestKey ? newsState.error : null
  const items = newsState.key === requestKey ? newsState.items : []
  const total = newsState.key === requestKey ? newsState.total : 0
  const sources = newsState.sources

  const handleSearchSubmit = useCallback(event => {
    event.preventDefault()
    window.clearTimeout(debounceTimerRef.current)
    const normalizedInput = sanitizeQuery(searchInput)
    setDraftQuery(null)
    setSearchParams(
      buildNewsSearchParams({
        q: normalizedInput,
        source: activeSource,
        category: activeCategory,
        page: 1,
      }),
    )
  }, [activeCategory, activeSource, searchInput, setSearchParams])

  const handleSourceChange = useCallback(event => {
    window.clearTimeout(debounceTimerRef.current)
    const nextSource = sanitizeSlug(event.target.value)
    setDraftQuery(null)
    setSearchParams(
      buildNewsSearchParams({
        q: sanitizeQuery(searchInput),
        source: nextSource,
        category: activeCategory,
        page: 1,
      }),
    )
  }, [activeCategory, searchInput, setSearchParams])

  const handleCategorySelect = useCallback(nextCategory => {
    window.clearTimeout(debounceTimerRef.current)
    const normalizedCategory = sanitizeSlug(nextCategory)
    setDraftQuery(null)
    setSearchParams(
      buildNewsSearchParams({
        q: sanitizeQuery(searchInput),
        source: activeSource,
        category: normalizedCategory,
        page: 1,
      }),
    )
  }, [activeSource, searchInput, setSearchParams])

  const handleResetFilters = useCallback(() => {
    window.clearTimeout(debounceTimerRef.current)
    setDraftQuery(null)
    setSearchParams(buildNewsSearchParams({ q: '', source: '', category: '', page: 1 }))
  }, [setSearchParams])

  const handlePageChange = useCallback(nextPage => {
    if (nextPage < 1) return
    setSearchParams(
      buildNewsSearchParams({
        q: activeQuery,
        source: activeSource,
        category: activeCategory,
        page: nextPage,
      }),
    )
  }, [activeCategory, activeQuery, activeSource, setSearchParams])

  const hasActiveFilters = Boolean(activeQuery || activeSource || activeCategory)
  const isUnfilteredFirstPage = !hasActiveFilters && activePage === 1
  const totalPages = Math.max(1, Math.ceil(total / NEWS_PAGE_LIMIT))
  const resultCountText = total === 1
    ? t('medicalNews.oneFound', { count: total })
    : t('medicalNews.manyFound', { count: total })
  const lastSyncLabel = formatLatestSyncIst(sources, interfaceLanguage)

  const { leadItem, supportingItems, remainingItems } = selectFeaturedNewsItems(items, {
    isUnfilteredFirstPage,
  })

  return (
    <div
      aria-labelledby="health-hub-tab-news"
      id="health-hub-news-panel"
      role="tabpanel"
    >
      {/* Compact Editorial Newsroom Hero */}
      <section className="mt-5 rounded-xl border border-[#d9d1c5] bg-white p-5 sm:p-6">
        <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2c7a68]">
              {t('medicalNews.heroEyebrow')}
            </p>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#0f2747] sm:text-3xl">
              {t('medicalNews.heroTitle')}
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              {t('medicalNews.heroCopy')}
            </p>

            <form className="mt-4 flex flex-col gap-2.5 sm:flex-row" onSubmit={handleSearchSubmit}>
              <label className="sr-only" htmlFor="medical-news-search">
                {t('medicalNews.searchLabel')}
              </label>
              <input
                className="min-h-11 flex-1 rounded-lg border border-[#d9d1c5] bg-[#f8f6f1]/60 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2c7a68] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2c7a68]/25"
                id="medical-news-search"
                maxLength={MAX_QUERY_LENGTH}
                onChange={event => setDraftQuery(event.target.value)}
                placeholder={t('medicalNews.searchPlaceholder')}
                type="search"
                value={searchInput}
              />
              <button
                className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-[#0f2747] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                type="submit"
              >
                {t('healthHub.searchSubmit')}
              </button>
            </form>

            {lastSyncLabel && (
              <p className="mt-3 text-xs font-medium text-slate-500">
                {t('medicalNews.lastSynced', { date: lastSyncLabel })}
              </p>
            )}
          </div>

          <div className="hidden lg:block">
            <NewsroomHeroIllustration className="h-auto w-full" />
          </div>
        </div>
      </section>

      {/* Compact Filter Toolbar */}
      <section
        aria-label={t('medicalNews.filtersLabel')}
        className="mt-4 flex flex-col gap-3 border-b border-[#d9d1c5] pb-4 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            aria-pressed={activeCategory === ''}
            className={`min-h-9 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
              activeCategory === ''
                ? 'bg-[#0f2747] text-white'
                : 'border border-[#d9d1c5] bg-white text-slate-700 hover:border-[#0f2747]/40 hover:text-[#0f2747]'
            }`}
            onClick={() => handleCategorySelect('')}
            type="button"
          >
            {t('healthHub.allCategories')}
          </button>
          {KNOWN_NEWS_CATEGORIES.map(category => {
            const selected = activeCategory === category
            return (
              <button
                aria-pressed={selected}
                className={`min-h-9 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
                  selected
                    ? 'bg-[#0f2747] text-white'
                    : 'border border-[#d9d1c5] bg-white text-slate-700 hover:border-[#0f2747]/40 hover:text-[#0f2747]'
                }`}
                key={category}
                onClick={() => handleCategorySelect(category)}
                type="button"
              >
                {formatNewsCategoryLabel(category, t)}
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <label className="sr-only" htmlFor="medical-news-source">
            {t('medicalNews.sourceLabel')}
          </label>
          <select
            aria-label={t('medicalNews.sourceLabel')}
            className="min-h-9 max-w-full rounded-lg border border-[#d9d1c5] bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#2c7a68] focus:outline-none focus:ring-2 focus:ring-[#2c7a68]/25"
            id="medical-news-source"
            onChange={handleSourceChange}
            value={activeSource}
          >
            <option value="">{t('medicalNews.allSources')}</option>
            {activeSource && !sources.some(src => src.key === activeSource) && (
              <option value={activeSource}>{activeSource}</option>
            )}
            {sources.map(src => (
              <option key={src.key} value={src.key}>
                {src.name}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <button
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white px-3 py-1.5 text-xs font-semibold text-[#0f2747] hover:border-[#0f2747]/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
              onClick={handleResetFilters}
              type="button"
            >
              {t('healthHub.resetFilters')}
            </button>
          )}

          {!loading && !error && (
            <span className="text-xs font-medium text-slate-600" role="status">
              {resultCountText}
            </span>
          )}
        </div>
      </section>

      {loading && (
        <div
          className="mt-6 rounded-xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600"
          role="status"
        >
          {t('medicalNews.loading')}
        </div>
      )}

      {!loading && error && (
        <section className="mt-6 rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-950" role="alert">
          <h3 className="text-lg font-semibold">{t('medicalNews.loadErrorTitle')}</h3>
          <p className="mt-1.5 text-sm text-rose-900">{t('medicalNews.loadErrorCopy')}</p>
          <button
            className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
            onClick={() => setReloadToken(token => token + 1)}
            type="button"
          >
            {t('common.tryAgain')}
          </button>
        </section>
      )}

      {!loading && !error && (
        <div className="mt-6">
          {items.length === 0 ? (
            <section className="rounded-xl border border-[#d9d1c5] bg-white p-8 text-center">
              <h3 className="text-lg font-semibold text-[#0f2747]">{t('medicalNews.emptyTitle')}</h3>
              <p className="mt-2 text-sm text-slate-600">
                {hasActiveFilters ? t('medicalNews.emptyFilteredCopy') : t('medicalNews.emptyUnfilteredCopy')}
              </p>
              {hasActiveFilters && (
                <button
                  className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                  onClick={handleResetFilters}
                  type="button"
                >
                  {t('healthHub.resetFilters')}
                </button>
              )}
            </section>
          ) : (
            <>
              {leadItem && (
                <section aria-label={t('medicalNews.featuredHeading')}>
                  <div className="mb-4 flex items-center gap-3">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0f2747]">
                      {t('medicalNews.featuredHeading')}
                    </h2>
                    <div className="h-px flex-1 bg-[#d9d1c5]" />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-7">
                      <MedicalNewsCard
                        interfaceLanguage={interfaceLanguage}
                        item={leadItem}
                        t={t}
                        variant="lead"
                      />
                    </div>

                    {supportingItems.length > 0 && (
                      <div className="divide-y divide-[#d9d1c5] rounded-xl border border-[#d9d1c5] bg-white p-4 sm:p-5 lg:col-span-5">
                        {supportingItems.map((item, idx) => (
                          <MedicalNewsCard
                            interfaceLanguage={interfaceLanguage}
                            item={item}
                            key={item.id}
                            t={t}
                            variantIndex={idx + 1}
                            variant="compact"
                          />
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {remainingItems.length > 0 && (
                <section
                  aria-label={leadItem ? t('medicalNews.latestHeading') : t('medicalNews.resultsHeading')}
                  className={leadItem ? 'mt-8' : ''}
                >
                  <div className="mb-4 flex items-center gap-3">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0f2747]">
                      {leadItem ? t('medicalNews.latestHeading') : t('medicalNews.resultsHeading')}
                    </h2>
                    <div className="h-px flex-1 bg-[#d9d1c5]" />
                  </div>

                  <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
                    {remainingItems.map((item, idx) => (
                      <MedicalNewsCard
                        interfaceLanguage={interfaceLanguage}
                        item={item}
                        key={item.id}
                        t={t}
                        variant="grid"
                        variantIndex={idx}
                      />
                    ))}
                  </div>
                </section>
              )}

              {totalPages > 1 && (
                <nav
                  aria-label={t('medicalNews.paginationLabel')}
                  className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-[#d9d1c5] pt-6"
                >
                  <button
                    className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={activePage <= 1}
                    onClick={() => handlePageChange(activePage - 1)}
                    type="button"
                  >
                    {t('common.previous')}
                  </button>

                  <span className="text-sm font-medium text-slate-700">
                    {t('results.page', { page: activePage, pages: totalPages })}
                  </span>

                  <button
                    className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747]/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={activePage >= totalPages}
                    onClick={() => handlePageChange(activePage + 1)}
                    type="button"
                  >
                    {t('common.next')}
                  </button>
                </nav>
              )}
            </>
          )}

          {/* Editorial Transparency & Source Notice */}
          <aside
            className="mt-8 rounded-xl border border-[#d9d1c5] bg-white/80 px-4 py-3 text-xs leading-5 text-slate-600"
            role="note"
          >
            <p>
              <strong className="font-semibold text-[#0f2747]">{t('medicalNews.noticeLabel')} </strong>
              {t('medicalNews.noticeCopy')}
            </p>
            <p className="mt-1 text-slate-500">
              {t('medicalNews.illustrationsNote')}
            </p>
          </aside>
        </div>
      )}
    </div>
  )
}
