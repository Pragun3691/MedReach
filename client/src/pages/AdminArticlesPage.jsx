import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AdminArticleReviewPanel } from '../components/AdminArticleReviewPanel.jsx'
import { ArticleStatusBadge } from '../components/ArticleStatusBadge.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { listAdminArticles } from '../lib/articleApi.js'

const PAGE_LIMIT = 20

const STATUS_FILTERS = [
  { value: 'pending_review', label: 'Pending review' },
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'archived', label: 'Archived' },
]

function formatQueueDate(value) {
  if (!value) return null
  return new Date(value).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function getQueueTimestampText(article) {
  if (article.status === 'pending_review' && article.submittedAt) {
    return `Submitted ${formatQueueDate(article.submittedAt)}`
  }
  if (article.status === 'published' && article.publishedAt) {
    return `Published ${formatQueueDate(article.publishedAt)}`
  }
  if (article.status === 'archived' && article.archivedAt) {
    return `Archived ${formatQueueDate(article.archivedAt)}`
  }
  if (article.updatedAt) {
    return `Updated ${formatQueueDate(article.updatedAt)}`
  }
  return null
}

function deduplicateArticles(existing, incoming) {
  const seenIds = new Set(existing.map(article => article.id))
  const uniqueAdditions = []
  for (const article of incoming) {
    if (seenIds.has(article.id)) continue
    seenIds.add(article.id)
    uniqueAdditions.push(article)
  }
  return [...existing, ...uniqueAdditions]
}

function isAuthorizationError(err) {
  return (
    err?.status === 401
    || err?.status === 403
    || err?.code === 'ACCOUNT_DISABLED'
    || err?.code === 'ROLE_FORBIDDEN'
    || err?.code === 'AUTHENTICATION_REQUIRED'
  )
}

export function AdminArticlesPage() {
  const [statusFilter, setStatusFilter] = useState('pending_review')
  const [editedAfterPublishOnly, setEditedAfterPublishOnly] = useState(false)
  const [items, setItems] = useState([])
  const [nextOffset, setNextOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [selectedArticleId, setSelectedArticleId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [errorContext, setErrorContext] = useState(null) // 'initial' | 'load_more' | 'refresh' | null
  const [moderationNotice, setModerationNotice] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [detailRefreshToken, setDetailRefreshToken] = useState(0)
  const [authGeneration, setAuthGeneration] = useState(0)

  const isMountedRef = useRef(true)
  const authInvalidatedRef = useRef(false)
  const authGenerationRef = useRef(0)
  const activeRequestIdRef = useRef(0)
  const initialControllerRef = useRef(null)
  const loadMoreControllerRef = useRef(null)
  const refreshControllerRef = useRef(null)
  const statusFilterRef = useRef(statusFilter)
  const editedAfterPublishRef = useRef(editedAfterPublishOnly)
  const selectedArticleIdRef = useRef(selectedArticleId)

  useEffect(() => {
    statusFilterRef.current = statusFilter
    editedAfterPublishRef.current = editedAfterPublishOnly
    selectedArticleIdRef.current = selectedArticleId
  }, [editedAfterPublishOnly, selectedArticleId, statusFilter])

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      initialControllerRef.current?.abort()
      loadMoreControllerRef.current?.abort()
      refreshControllerRef.current?.abort()
    }
  }, [])

  const resetQueueForReload = useCallback(() => {
    activeRequestIdRef.current += 1
    initialControllerRef.current?.abort()
    loadMoreControllerRef.current?.abort()
    refreshControllerRef.current?.abort()
    setItems([])
    setNextOffset(0)
    setHasMore(false)
    selectedArticleIdRef.current = null
    setSelectedArticleId(null)
    setError(null)
    setErrorContext(null)
    setLoading(true)
    setLoadingMore(false)
    setRefreshing(false)
  }, [])

  const handleStatusChange = useCallback(nextStatus => {
    if (nextStatus === statusFilter) return
    statusFilterRef.current = nextStatus
    setModerationNotice('')
    resetQueueForReload()
    setStatusFilter(nextStatus)
  }, [resetQueueForReload, statusFilter])

  const handleEditedToggle = useCallback(event => {
    const nextChecked = event.target.checked
    editedAfterPublishRef.current = nextChecked
    setModerationNotice('')
    resetQueueForReload()
    setEditedAfterPublishOnly(nextChecked)
  }, [resetQueueForReload])

  const handleRetry = useCallback(() => {
    setModerationNotice('')
    resetQueueForReload()
    setReloadToken(token => token + 1)
  }, [resetQueueForReload])

  const handleDetailAuthorizationError = useCallback((authErr, sourceGeneration) => {
    if (sourceGeneration !== undefined && sourceGeneration !== authGenerationRef.current) return
    const nextGen = authGenerationRef.current + 1
    authGenerationRef.current = nextGen
    setAuthGeneration(nextGen)
    authInvalidatedRef.current = true
    activeRequestIdRef.current += 1
    initialControllerRef.current?.abort()
    loadMoreControllerRef.current?.abort()
    refreshControllerRef.current?.abort()
    setItems([])
    setNextOffset(0)
    setHasMore(false)
    selectedArticleIdRef.current = null
    setSelectedArticleId(null)
    setModerationNotice('')
    setError(authErr)
    setErrorContext(null)
    setLoading(false)
    setLoadingMore(false)
    setRefreshing(false)
  }, [])

  const startAuthoritativeRefresh = useCallback(() => {
    if (!isMountedRef.current || authInvalidatedRef.current) return

    activeRequestIdRef.current += 1
    const requestId = activeRequestIdRef.current
    const startAuthGen = authGenerationRef.current
    initialControllerRef.current?.abort()
    loadMoreControllerRef.current?.abort()
    refreshControllerRef.current?.abort()

    const controller = new AbortController()
    refreshControllerRef.current = controller

    setLoading(false)
    setLoadingMore(false)
    setRefreshing(true)
    setError(null)
    setErrorContext(null)
    setNextOffset(0)
    setHasMore(false)

    const currentStatus = statusFilterRef.current
    const currentEditedOnly = editedAfterPublishRef.current

    listAdminArticles({
      status: currentStatus || undefined,
      editedAfterPublish: currentEditedOnly ? true : undefined,
      limit: PAGE_LIMIT,
      offset: 0,
      signal: controller.signal,
    })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        const rawItems = data.items ?? []
        const deduped = deduplicateArticles([], rawItems)
        setItems(deduped)
        setNextOffset(rawItems.length)
        setHasMore(Boolean(data.hasMore))
        if (selectedArticleIdRef.current == null) {
          const nextSelected = deduped[0]?.id ?? null
          selectedArticleIdRef.current = nextSelected
          setSelectedArticleId(nextSelected)
        }
        setError(null)
        setErrorContext(null)
        setLoading(false)
        setRefreshing(false)
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setLoading(false)
        setRefreshing(false)
        if (isAuthorizationError(err)) {
          handleDetailAuthorizationError(err, startAuthGen)
          return
        }
        setError(err)
        setErrorContext('refresh')
      })
  }, [handleDetailAuthorizationError])

  const handleModerationSuccess = useCallback(({ article, action, panelActive, authGeneration: sourceGeneration }) => {
    if (!isMountedRef.current || authInvalidatedRef.current) return
    if (sourceGeneration !== undefined && sourceGeneration !== authGenerationRef.current) return

    const noticeByAction = {
      approve: `Approved "${article.title?.trim() || 'Untitled draft'}" and published.`,
      reject: `Rejected "${article.title?.trim() || 'Untitled draft'}" and returned it to the Doctor.`,
      archive: `Archived "${article.title?.trim() || 'Untitled draft'}" and removed it from public listings.`,
    }
    setModerationNotice(noticeByAction[action] ?? 'Moderation action completed.')

    if (!panelActive && selectedArticleIdRef.current === article.id) {
      setDetailRefreshToken(token => token + 1)
    }

    startAuthoritativeRefresh()
  }, [startAuthoritativeRefresh])

  useEffect(() => {
    initialControllerRef.current?.abort()
    refreshControllerRef.current?.abort()
    const controller = new AbortController()
    initialControllerRef.current = controller
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const startAuthGen = authGenerationRef.current

    listAdminArticles({
      status: statusFilter || undefined,
      editedAfterPublish: editedAfterPublishOnly ? true : undefined,
      limit: PAGE_LIMIT,
      offset: 0,
      signal: controller.signal,
    })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (authInvalidatedRef.current) {
          authInvalidatedRef.current = false
          const nextGen = authGenerationRef.current + 1
          authGenerationRef.current = nextGen
          setAuthGeneration(nextGen)
        }
        const rawItems = data.items ?? []
        const deduped = deduplicateArticles([], rawItems)
        const nextSelected = deduped[0]?.id ?? null
        setItems(deduped)
        setNextOffset(rawItems.length)
        setHasMore(Boolean(data.hasMore))
        selectedArticleIdRef.current = nextSelected
        setSelectedArticleId(nextSelected)
        setError(null)
        setErrorContext(null)
        setLoading(false)
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (isAuthorizationError(err)) {
          handleDetailAuthorizationError(err, startAuthGen)
          return
        }
        setItems([])
        setNextOffset(0)
        setHasMore(false)
        selectedArticleIdRef.current = null
        setSelectedArticleId(null)
        setError(err)
        setErrorContext('initial')
        setLoading(false)
      })

    return () => {
      controller.abort()
      loadMoreControllerRef.current?.abort()
      refreshControllerRef.current?.abort()
    }
  }, [editedAfterPublishOnly, handleDetailAuthorizationError, reloadToken, statusFilter])

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || refreshing || !hasMore || authInvalidatedRef.current) return

    loadMoreControllerRef.current?.abort()
    const controller = new AbortController()
    loadMoreControllerRef.current = controller

    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const startAuthGen = authGenerationRef.current
    setLoadingMore(true)
    setError(null)
    setErrorContext(null)

    listAdminArticles({
      status: statusFilter || undefined,
      editedAfterPublish: editedAfterPublishOnly ? true : undefined,
      limit: PAGE_LIMIT,
      offset: nextOffset,
      signal: controller.signal,
    })
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        const rawItems = data.items ?? []
        setItems(prev => deduplicateArticles(prev, rawItems))
        setNextOffset(prev => prev + rawItems.length)
        setHasMore(Boolean(data.hasMore))
        setLoadingMore(false)
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (isAuthorizationError(err)) {
          handleDetailAuthorizationError(err, startAuthGen)
          return
        }
        setError(err)
        setErrorContext('load_more')
        setLoadingMore(false)
      })
  }, [editedAfterPublishOnly, handleDetailAuthorizationError, hasMore, loading, loadingMore, nextOffset, refreshing, statusFilter])

  const isAuthErr = isAuthorizationError(error)
  const isAccountDisabled = error?.code === 'ACCOUNT_DISABLED'
  const isNeedsLogin = error?.status === 401 || error?.code === 'AUTHENTICATION_REQUIRED'

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f1] text-slate-900">
      <PublicHeader editorial forceEnglish />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div className="border-b border-[#d9d1c5] pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2c7a68]">Admin Moderation</p>
          <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[#0f2747]">Health Article Moderation</h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
            Inspect submitted, published, and post-publish edited Health Hub articles.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div aria-label="Filter articles by status" className="flex flex-wrap gap-2" role="group">
            {STATUS_FILTERS.map(filter => {
              const active = statusFilter === filter.value
              return (
                <button
                  aria-pressed={active}
                  className={`min-h-10 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2 ${
                    active
                      ? 'border-[#0f2747] bg-[#0f2747] text-white'
                      : 'border-[#d9d1c5] bg-white text-slate-700 hover:border-[#0f2747]/40 hover:text-[#0f2747]'
                  }`}
                  key={filter.value || 'all'}
                  onClick={() => handleStatusChange(filter.value)}
                  type="button"
                >
                  {filter.label}
                </button>
              )
            })}
          </div>

          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 rounded-xl border border-[#d9d1c5] bg-white px-3.5 py-2 text-sm font-medium text-slate-800">
            <input
              checked={editedAfterPublishOnly}
              className="size-4 rounded border-slate-300 text-[#2c7a68] focus:ring-[#2c7a68]"
              onChange={handleEditedToggle}
              type="checkbox"
            />
            <span>Edited after publish</span>
          </label>
        </div>

        {editedAfterPublishOnly && statusFilter && statusFilter !== 'published' && (
          <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-950" role="note">
            Note: Edited-after-publish combines with the selected status filter. Choose <strong>Published</strong> or <strong>All</strong> to view live articles edited after publication.
          </p>
        )}

        {loading && (
          <div className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600" role="status">
            Loading moderation queue…
          </div>
        )}

        {!loading && isAuthErr && (
          <section className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950" role="alert">
            <h2 className="text-lg font-semibold">
              {isAccountDisabled ? 'Account disabled' : isNeedsLogin ? 'Sign in required' : 'Admin access required'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-rose-900">
              {error.message || 'You are not authorized to access admin article moderation.'}
            </p>
            {isNeedsLogin && (
              <Link
                className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960]"
                to="/login"
              >
                Go to login
              </Link>
            )}
          </section>
        )}

        {moderationNotice && !isAuthErr && (
          <div
            className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
            role="status"
          >
            {moderationNotice}
          </div>
        )}

        {refreshing && !loading && !isAuthErr && (
          <div
            className="mt-4 rounded-xl border border-[#d9d1c5] bg-white px-4 py-2.5 text-sm font-medium text-slate-600"
            role="status"
          >
            Refreshing moderation queue…
          </div>
        )}

        {!loading && error && !isAuthErr && (
          <section className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950" role="alert">
            <h2 className="text-lg font-semibold">
              {errorContext === 'refresh'
                ? 'Moderation succeeded, but we could not refresh the queue'
                : errorContext === 'load_more'
                  ? 'We could not load more articles'
                  : 'We could not load the moderation queue'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-rose-900">{error.message}</p>
            <button
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
              onClick={
                errorContext === 'refresh'
                  ? startAuthoritativeRefresh
                  : errorContext === 'load_more'
                    ? handleLoadMore
                    : handleRetry
              }
              type="button"
            >
              Try again
            </button>
          </section>
        )}

        {!loading && !error && items.length === 0 && !selectedArticleId && (
          <section className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center">
            <h2 className="text-lg font-semibold text-[#0f2747]">No articles in this queue</h2>
            <p className="mt-2 text-sm text-slate-600">
              {statusFilter || editedAfterPublishOnly
                ? 'No articles match the active moderation filters.'
                : 'No articles have been created yet.'}
            </p>
          </section>
        )}

        {!loading && !isAuthErr && (items.length > 0 || selectedArticleId) && (
          <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
            <section aria-label="Moderation queue" className="min-w-0 space-y-3">
              {items.length === 0 && (
                <div className="rounded-2xl border border-[#d9d1c5] bg-white p-6 text-center text-sm text-slate-600">
                  No articles remain in this filtered queue.
                </div>
              )}
              {items.map(article => {
                const isSelected = article.id === selectedArticleId
                const timestampText = getQueueTimestampText(article)
                return (
                  <button
                    aria-pressed={isSelected}
                    className={`w-full rounded-2xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
                      isSelected
                        ? 'border-[#0f2747] bg-white ring-2 ring-[#0f2747]/15'
                        : 'border-[#d9d1c5] bg-white hover:border-[#0f2747]/45'
                    }`}
                    key={article.id}
                    onClick={() => {
                      selectedArticleIdRef.current = article.id
                      setSelectedArticleId(article.id)
                    }}
                    type="button"
                  >
                    <span className="flex flex-wrap items-center gap-2">
                      <ArticleStatusBadge
                        lastEditedAfterPublishAt={article.lastEditedAfterPublishAt}
                        status={article.status}
                      />
                      <span className="rounded-full bg-[#f8f6f1] px-2 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-[#d9d1c5]">
                        {article.language === 'hi' ? 'Hindi' : 'English'}
                      </span>
                    </span>

                    <span className="mt-2 block break-words text-base font-semibold text-[#0f2747]">
                      {article.title?.trim() || 'Untitled draft'}
                    </span>

                    <span className="mt-1 block break-words text-xs font-medium text-slate-700">
                      {article.author?.fullName || 'Unknown Doctor'}
                      {' · '}
                      {article.category ? article.category.nameEn : 'Uncategorized'}
                    </span>

                    {timestampText && (
                      <span className="mt-1 block text-xs text-slate-500">{timestampText}</span>
                    )}
                  </button>
                )
              })}

              {hasMore && (
                <div className="flex flex-col items-center gap-2 pt-1">
                  <button
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-[#0f2747]/25 bg-white px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60"
                    disabled={loadingMore || refreshing}
                    onClick={handleLoadMore}
                    type="button"
                  >
                    {loadingMore ? 'Loading more…' : 'Load more'}
                  </button>
                  {loadingMore && (
                    <span className="sr-only" role="status">
                      Loading more articles…
                    </span>
                  )}
                </div>
              )}
            </section>

            <AdminArticleReviewPanel
              articleId={selectedArticleId}
              authGeneration={authGeneration}
              key={selectedArticleId ?? 'none'}
              onAuthorizationError={handleDetailAuthorizationError}
              onModerationSuccess={handleModerationSuccess}
              refreshToken={detailRefreshToken}
            />
          </div>
        )}
      </main>

      <PublicFooter />
    </div>
  )
}
