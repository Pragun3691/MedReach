import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { MedicalNewsSection } from '../components/MedicalNewsSection.jsx'
import { PublicArticleCard } from '../components/PublicArticleCard.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { listArticleCategories, listPublicArticles } from '../lib/articleApi.js'

const PAGE_LIMIT = 12
const MAX_QUERY_LENGTH = 120
const MAX_OFFSET = 1000000
const CATEGORY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function hasControlCharacters(value) {
  return /\p{Cc}/u.test(value)
}

function sanitizeSearchQuery(rawValue) {
  if (typeof rawValue !== 'string') return ''
  const trimmed = rawValue.trim()
  if (!trimmed || hasControlCharacters(trimmed)) return ''
  return [...trimmed].slice(0, MAX_QUERY_LENGTH).join('')
}

function sanitizeCategorySlug(rawValue) {
  if (typeof rawValue !== 'string') return ''
  const trimmed = rawValue.trim()
  if (!trimmed || trimmed.length > 60 || !CATEGORY_SLUG_PATTERN.test(trimmed)) return ''
  return trimmed
}

function sanitizeArticleLanguage(rawValue) {
  return rawValue === 'en' || rawValue === 'hi' ? rawValue : ''
}

function sanitizePageNumber(rawValue) {
  if (typeof rawValue !== 'string' || !/^[1-9]\d*$/.test(rawValue.trim())) return 1
  const parsed = Number(rawValue.trim())
  if (!Number.isSafeInteger(parsed) || parsed < 1) return 1
  if ((parsed - 1) * PAGE_LIMIT > MAX_OFFSET) return 1
  return parsed
}

function buildSearchParams({ q, category, language, page }) {
  const next = new URLSearchParams()
  if (q) next.set('q', q)
  if (category) next.set('category', category)
  if (language) next.set('language', language)
  if (page > 1) next.set('page', String(page))
  return next
}

export function HealthHubPage() {
  const { language: interfaceLanguage, t } = useLanguage()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get('tab') === 'news' ? 'news' : 'articles'

  const activeQuery = useMemo(() => sanitizeSearchQuery(searchParams.get('q') ?? ''), [searchParams])
  const activeCategory = useMemo(() => sanitizeCategorySlug(searchParams.get('category') ?? ''), [searchParams])
  const activeArticleLanguage = useMemo(() => sanitizeArticleLanguage(searchParams.get('language') ?? ''), [searchParams])
  const activePage = useMemo(() => sanitizePageNumber(searchParams.get('page') ?? ''), [searchParams])
  const offset = (activePage - 1) * PAGE_LIMIT

  const [prevLocationKey, setPrevLocationKey] = useState(location.key)
  const [visitCount, setVisitCount] = useState(0)
  const [draftQuery, setDraftQuery] = useState(null)
  if (prevLocationKey !== location.key) {
    setPrevLocationKey(location.key)
    setVisitCount(count => count + 1)
    if (draftQuery !== null) setDraftQuery(null)
  }

  const searchInput = draftQuery ?? activeQuery
  const [categoriesReloadToken, setCategoriesReloadToken] = useState(0)
  const [categoriesState, setCategoriesState] = useState({ token: -1, items: [], error: false })

  const [reloadToken, setReloadToken] = useState(0)
  const requestKey = `${visitCount}\0${activeQuery}\0${activeCategory}\0${activeArticleLanguage}\0${offset}\0${reloadToken}`
  const [articlesState, setArticlesState] = useState({ key: null, items: [], total: 0, error: null })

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

  // Debounce search input updates to URL search params, resetting to page 1.
  useEffect(() => {
    window.clearTimeout(debounceTimerRef.current)
    if (activeTab !== 'articles' || draftQuery === null) return undefined
    const normalizedInput = sanitizeSearchQuery(draftQuery)
    if (normalizedInput === activeQuery) return undefined

    const timer = window.setTimeout(() => {
      setDraftQuery(null)
      setSearchParams(
        buildSearchParams({
          q: normalizedInput,
          category: activeCategory,
          language: activeArticleLanguage,
          page: 1,
        }),
      )
    }, 250)
    debounceTimerRef.current = timer

    return () => {
      window.clearTimeout(timer)
      if (debounceTimerRef.current === timer) debounceTimerRef.current = null
    }
  }, [activeArticleLanguage, activeCategory, activeQuery, activeTab, draftQuery, setSearchParams])

  // Load predefined article categories.
  useEffect(() => {
    if (activeTab !== 'articles') return undefined
    const controller = new AbortController()
    const targetToken = categoriesReloadToken

    listArticleCategories(controller.signal)
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted) return
        setCategoriesState({ token: targetToken, items: data.items ?? [], error: false })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted) return
        setCategoriesState(prev => ({ token: targetToken, items: prev.items, error: true }))
      })

    return () => controller.abort()
  }, [activeTab, categoriesReloadToken])

  // Load public articles matching validated URL parameters.
  useEffect(() => {
    if (activeTab !== 'articles') return undefined
    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetKey = requestKey

    listPublicArticles({
      q: activeQuery || undefined,
      category: activeCategory || undefined,
      language: activeArticleLanguage || undefined,
      limit: PAGE_LIMIT,
      offset,
      signal: controller.signal,
    })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setArticlesState({
          key: targetKey,
          items: data.items ?? [],
          total: Number(data.total ?? 0),
          error: null,
        })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setArticlesState({
          key: targetKey,
          items: [],
          total: 0,
          error: err,
        })
      })

    return () => controller.abort()
  }, [activeArticleLanguage, activeCategory, activeQuery, activeTab, offset, reloadToken, requestKey])

  const categories = categoriesState.items
  const categoriesLoading = categoriesState.token !== categoriesReloadToken
  const categoriesLoaded = categoriesState.token === categoriesReloadToken && !categoriesState.error
  const categoriesError = categoriesState.token === categoriesReloadToken && categoriesState.error
  const isKnownCategory = !activeCategory || categories.some(category => category.slug === activeCategory)

  const loading = articlesState.key !== requestKey
  const error = articlesState.key === requestKey ? articlesState.error : null
  const articles = articlesState.key === requestKey ? articlesState.items : []
  const total = articlesState.key === requestKey ? articlesState.total : 0

  // Remove syntactically valid but unknown category slugs once authoritative categories load.
  useEffect(() => {
    if (!categoriesLoaded || !activeCategory || isKnownCategory) return
    setSearchParams(
      buildSearchParams({
        q: activeQuery,
        category: '',
        language: activeArticleLanguage,
        page: 1,
      }),
      { replace: true },
    )
  }, [activeArticleLanguage, activeCategory, activeQuery, categoriesLoaded, isKnownCategory, setSearchParams])

  // Recover out-of-range pagination (direct URLs or shrinking result sets) without adding history entries.
  const maxValidPage = Math.max(
    1,
    Math.min(Math.ceil(total / PAGE_LIMIT), Math.floor(MAX_OFFSET / PAGE_LIMIT) + 1),
  )
  useEffect(() => {
    if (categoriesLoaded && activeCategory && !isKnownCategory) return
    if (loading || error || articles.length > 0 || activePage <= maxValidPage) return
    setSearchParams(
      buildSearchParams({
        q: activeQuery,
        category: activeCategory,
        language: activeArticleLanguage,
        page: maxValidPage,
      }),
      { replace: true },
    )
  }, [activeArticleLanguage, activeCategory, activePage, activeQuery, articles.length, categoriesLoaded, error, isKnownCategory, loading, maxValidPage, setSearchParams])

  const handleSearchSubmit = useCallback(event => {
    event.preventDefault()
    window.clearTimeout(debounceTimerRef.current)
    const normalizedInput = sanitizeSearchQuery(searchInput)
    setDraftQuery(null)
    setSearchParams(
      buildSearchParams({
        q: normalizedInput,
        category: activeCategory,
        language: activeArticleLanguage,
        page: 1,
      }),
    )
  }, [activeArticleLanguage, activeCategory, searchInput, setSearchParams])

  const handleCategoryChange = useCallback(event => {
    window.clearTimeout(debounceTimerRef.current)
    const nextCategory = sanitizeCategorySlug(event.target.value)
    const pendingQuery = sanitizeSearchQuery(searchInput)
    setDraftQuery(null)
    setSearchParams(
      buildSearchParams({
        q: pendingQuery,
        category: nextCategory,
        language: activeArticleLanguage,
        page: 1,
      }),
    )
  }, [activeArticleLanguage, searchInput, setSearchParams])

  const handleArticleLanguageChange = useCallback(event => {
    window.clearTimeout(debounceTimerRef.current)
    const nextLanguage = sanitizeArticleLanguage(event.target.value)
    const pendingQuery = sanitizeSearchQuery(searchInput)
    setDraftQuery(null)
    setSearchParams(
      buildSearchParams({
        q: pendingQuery,
        category: activeCategory,
        language: nextLanguage,
        page: 1,
      }),
    )
  }, [activeCategory, searchInput, setSearchParams])

  const handleResetFilters = useCallback(() => {
    window.clearTimeout(debounceTimerRef.current)
    setDraftQuery(null)
    setSearchParams(new URLSearchParams())
  }, [setSearchParams])

  const handlePageChange = useCallback(nextPage => {
    if (nextPage < 1) return
    setSearchParams(
      buildSearchParams({
        q: activeQuery,
        category: activeCategory,
        language: activeArticleLanguage,
        page: nextPage,
      }),
    )
  }, [activeArticleLanguage, activeCategory, activeQuery, setSearchParams])

  const handleTabChange = useCallback(nextTab => {
    if (nextTab === activeTab) return
    window.clearTimeout(debounceTimerRef.current)
    setDraftQuery(null)
    if (nextTab === 'news') {
      const next = new URLSearchParams()
      next.set('tab', 'news')
      setSearchParams(next)
    } else {
      setSearchParams(new URLSearchParams())
    }
  }, [activeTab, setSearchParams])

  const articlesTabRef = useRef(null)
  const newsTabRef = useRef(null)

  const handleTabKeyDown = useCallback((event, currentTab) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      const nextTab = currentTab === 'articles' ? 'news' : 'articles'
      handleTabChange(nextTab)
      const targetRef = nextTab === 'news' ? newsTabRef : articlesTabRef
      targetRef.current?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      handleTabChange('articles')
      articlesTabRef.current?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      handleTabChange('news')
      newsTabRef.current?.focus()
    }
  }, [handleTabChange])

  const hasActiveFilters = Boolean(activeQuery || activeCategory || activeArticleLanguage)
  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT))
  const resultCountText = total === 1
    ? t('healthHub.oneFound', { count: total })
    : t('healthHub.manyFound', { count: total })

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f1] text-slate-900">
      <PublicHeader editorial />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div className="border-b border-[#d9d1c5] pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2c7a68]">
            {t('healthHub.eyebrow')}
          </p>
          <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[#0f2747] sm:text-4xl">
            {t('healthHub.title')}
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600 sm:text-base">
            {t('healthHub.copy')}
          </p>

          <div
            aria-label={t('healthHub.tabsLabel')}
            className="mt-5 flex flex-wrap gap-2 border-b border-[#d9d1c5]"
            role="tablist"
          >
            <button
              aria-controls="health-hub-articles-panel"
              aria-selected={activeTab === 'articles'}
              className={`min-h-11 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
                activeTab === 'articles'
                  ? 'border-[#0f2747] text-[#0f2747]'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-[#0f2747]'
              }`}
              id="health-hub-tab-articles"
              onClick={() => handleTabChange('articles')}
              onKeyDown={event => handleTabKeyDown(event, 'articles')}
              ref={articlesTabRef}
              role="tab"
              tabIndex={activeTab === 'articles' ? 0 : -1}
              type="button"
            >
              {t('healthHub.tabArticles')}
            </button>
            <button
              aria-controls="health-hub-news-panel"
              aria-selected={activeTab === 'news'}
              className={`min-h-11 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
                activeTab === 'news'
                  ? 'border-[#0f2747] text-[#0f2747]'
                  : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-[#0f2747]'
              }`}
              id="health-hub-tab-news"
              onClick={() => handleTabChange('news')}
              onKeyDown={event => handleTabKeyDown(event, 'news')}
              ref={newsTabRef}
              role="tab"
              tabIndex={activeTab === 'news' ? 0 : -1}
              type="button"
            >
              {t('healthHub.tabNews')}
            </button>
          </div>
        </div>

        {activeTab === 'news' ? (
          <MedicalNewsSection interfaceLanguage={interfaceLanguage} t={t} />
        ) : (
          <div
            aria-labelledby="health-hub-tab-articles"
            id="health-hub-articles-panel"
            role="tabpanel"
          >
        <div
          className="mt-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950"
          role="note"
        >
          <strong className="font-semibold">{t('healthHub.disclaimerLabel')} </strong>
          {t('healthHub.disclaimerCopy')}
        </div>

        <section aria-label={t('healthHub.filtersLabel')} className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-4 shadow-xs sm:p-5">
          <form className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]" onSubmit={handleSearchSubmit}>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600" htmlFor="health-hub-search">
                {t('healthHub.searchLabel')}
              </label>
              <input
                className="mt-1.5 min-h-11 w-full rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/50 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#2c7a68] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#2c7a68]/25"
                id="health-hub-search"
                maxLength={MAX_QUERY_LENGTH}
                onChange={event => setDraftQuery(event.target.value)}
                placeholder={t('healthHub.searchPlaceholder')}
                type="search"
                value={searchInput}
              />
            </div>

            <div className="flex items-end">
              <button
                className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-[#0f2747] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] md:w-auto"
                type="submit"
              >
                {t('healthHub.searchSubmit')}
              </button>
            </div>
          </form>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,16rem)_minmax(0,14rem)_auto] lg:items-end">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600" htmlFor="health-hub-category">
                {t('healthHub.categoryLabel')}
              </label>
              <select
                className="mt-1.5 min-h-11 w-full rounded-xl border border-[#d9d1c5] bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#2c7a68] focus:outline-none focus:ring-2 focus:ring-[#2c7a68]/25"
                id="health-hub-category"
                onChange={handleCategoryChange}
                value={activeCategory}
              >
                <option value="">{t('healthHub.allCategories')}</option>
                {activeCategory && !categories.some(category => category.slug === activeCategory) && (
                  <option value={activeCategory}>{activeCategory}</option>
                )}
                {categories.map(category => (
                  <option key={category.slug} value={category.slug}>
                    {interfaceLanguage === 'hi' ? category.nameHi : category.nameEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600" htmlFor="health-hub-language">
                {t('healthHub.articleLanguageLabel')}
              </label>
              <select
                className="mt-1.5 min-h-11 w-full rounded-xl border border-[#d9d1c5] bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#2c7a68] focus:outline-none focus:ring-2 focus:ring-[#2c7a68]/25"
                id="health-hub-language"
                onChange={handleArticleLanguageChange}
                value={activeArticleLanguage}
              >
                <option value="">{t('healthHub.allLanguages')}</option>
                <option value="en">{t('healthHub.articleLanguageEn')}</option>
                <option value="hi">{t('healthHub.articleLanguageHi')}</option>
              </select>
            </div>

            {hasActiveFilters && (
              <div>
                <button
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[#d9d1c5] bg-[#f8f6f1] px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747]/50 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
                  onClick={handleResetFilters}
                  type="button"
                >
                  {t('healthHub.resetFilters')}
                </button>
              </div>
            )}
          </div>

          {categoriesLoading && (
            <p className="mt-3 text-xs text-slate-500" role="status">
              {t('healthHub.categoriesLoading')}
            </p>
          )}

          {categoriesError && (
            <p className="mt-3 text-xs text-amber-800" role="status">
              {t('healthHub.categoriesError')}{' '}
              <button
                className="font-semibold underline hover:text-amber-950"
                onClick={() => setCategoriesReloadToken(token => token + 1)}
                type="button"
              >
                {t('common.tryAgain')}
              </button>
            </p>
          )}
        </section>

        {loading && (
          <div
            className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600"
            role="status"
          >
            {t('healthHub.loading')}
          </div>
        )}

        {!loading && error && (
          <section className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950" role="alert">
            <h2 className="text-lg font-semibold">{t('healthHub.loadErrorTitle')}</h2>
            <p className="mt-1.5 text-sm text-rose-900">{t('healthHub.loadErrorCopy')}</p>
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
            <p className="text-sm font-medium text-slate-700" role="status">
              {resultCountText}
            </p>

            {articles.length === 0 ? (
              <section className="mt-4 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center">
                <h2 className="text-lg font-semibold text-[#0f2747]">{t('healthHub.emptyTitle')}</h2>
                <p className="mt-2 text-sm text-slate-600">
                  {hasActiveFilters ? t('healthHub.emptyFilteredCopy') : t('healthHub.emptyUnfilteredCopy')}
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
                <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {articles.map(article => (
                    <PublicArticleCard
                      article={article}
                      interfaceLanguage={interfaceLanguage}
                      key={article.id}
                      returnTo={`/health-hub${location.search}`}
                      t={t}
                    />
                  ))}
                </div>

                {totalPages > 1 && (
                  <nav
                    aria-label={t('healthHub.paginationLabel')}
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
          </div>
        )}
          </div>
        )}
      </main>

      <PublicFooter />
    </div>
  )
}
