import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArticleStatusBadge } from '../components/ArticleStatusBadge.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { listDoctorArticles } from '../lib/articleApi.js'

const PAGE_LIMIT = 20

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending_review', label: 'Pending review' },
  { value: 'published', label: 'Published' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'archived', label: 'Archived' },
]

const ACTION_LABELS = {
  draft: 'Continue writing',
  rejected: 'Revise article',
  pending_review: 'View article',
  published: 'Edit article',
  archived: 'View article',
}

function formatArticleTimestamp(value) {
  if (!value) return null
  return new Date(value).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

function getRelevantTimestampText(article) {
  if (article.status === 'published' && article.publishedAt) {
    return `Published ${formatArticleTimestamp(article.publishedAt)}`
  }
  if (article.status === 'pending_review' && article.submittedAt) {
    return `Submitted ${formatArticleTimestamp(article.submittedAt)}`
  }
  if (article.status === 'archived' && article.archivedAt) {
    return `Archived ${formatArticleTimestamp(article.archivedAt)}`
  }
  if (article.updatedAt) {
    return `Updated ${formatArticleTimestamp(article.updatedAt)}`
  }
  return null
}

function formatLanguageLabel(language) {
  if (language === 'hi') return 'Hindi'
  if (language === 'en') return 'English'
  return language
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

function isAuthorizationOrEligibilityError(err) {
  return (
    err?.status === 401
    || err?.status === 403
    || err?.code === 'DOCTOR_NOT_APPROVED'
    || err?.code === 'ACCOUNT_DISABLED'
    || err?.code === 'ROLE_FORBIDDEN'
    || err?.code === 'AUTHENTICATION_REQUIRED'
  )
}

export function DoctorArticlesPage() {
  const [statusFilter, setStatusFilter] = useState('')
  const [items, setItems] = useState([])
  const [nextOffset, setNextOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [eligibilityVerified, setEligibilityVerified] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState(null)
  const [reloadToken, setReloadToken] = useState(0)

  const activeRequestIdRef = useRef(0)
  const loadMoreControllerRef = useRef(null)

  const handleFilterChange = useCallback(nextStatus => {
    if (nextStatus === statusFilter) return
    loadMoreControllerRef.current?.abort()
    setStatusFilter(nextStatus)
    setItems([])
    setNextOffset(0)
    setHasMore(false)
    setError(null)
    setLoading(true)
    setLoadingMore(false)
  }, [statusFilter])

  const handleRetry = useCallback(() => {
    loadMoreControllerRef.current?.abort()
    setItems([])
    setNextOffset(0)
    setHasMore(false)
    setEligibilityVerified(false)
    setError(null)
    setLoading(true)
    setLoadingMore(false)
    setReloadToken(token => token + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId

    listDoctorArticles({
      status: statusFilter || undefined,
      limit: PAGE_LIMIT,
      offset: 0,
      signal: controller.signal,
    })
      .then(data => {
        if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        const rawItems = data.items ?? []
        setItems(deduplicateArticles([], rawItems))
        setNextOffset(rawItems.length)
        setHasMore(Boolean(data.hasMore))
        setEligibilityVerified(true)
        setError(null)
        setLoading(false)
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setItems([])
        setNextOffset(0)
        setHasMore(false)
        if (isAuthorizationOrEligibilityError(err)) {
          setEligibilityVerified(false)
        }
        setError(err)
        setLoading(false)
      })

    return () => {
      controller.abort()
      loadMoreControllerRef.current?.abort()
    }
  }, [statusFilter, reloadToken])

  const handleLoadMore = useCallback(() => {
    if (loading || loadingMore || !hasMore) return

    loadMoreControllerRef.current?.abort()
    const controller = new AbortController()
    loadMoreControllerRef.current = controller

    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    setLoadingMore(true)
    setError(null)

    listDoctorArticles({
      status: statusFilter || undefined,
      limit: PAGE_LIMIT,
      offset: nextOffset,
      signal: controller.signal,
    })
      .then(data => {
        if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        const rawItems = data.items ?? []
        setItems(prev => deduplicateArticles(prev, rawItems))
        setNextOffset(prev => prev + rawItems.length)
        setHasMore(Boolean(data.hasMore))
        setLoadingMore(false)
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (isAuthorizationOrEligibilityError(err)) {
          setItems([])
          setNextOffset(0)
          setHasMore(false)
          setEligibilityVerified(false)
        }
        setError(err)
        setLoadingMore(false)
      })
  }, [hasMore, loading, loadingMore, nextOffset, statusFilter])

  const isDoctorNotApproved = error?.code === 'DOCTOR_NOT_APPROVED'
  const isAccountDisabled = error?.code === 'ACCOUNT_DISABLED'
  const isAuthError = error?.status === 401 || error?.code === 'AUTHENTICATION_REQUIRED'
  const isRoleForbidden = error?.status === 403 && !isDoctorNotApproved && !isAccountDisabled
  const canCreateArticle = eligibilityVerified && !loading && !isDoctorNotApproved && !isAccountDisabled && !isAuthError && !isRoleForbidden

  return (
    <div className="flex min-h-screen flex-col bg-[#f8f6f1] text-slate-900">
      <PublicHeader editorial forceEnglish />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 border-b border-[#d9d1c5] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2c7a68]">Health Hub</p>
            <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[#0f2747]">My Health Articles</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Create, submit, and track your educational health articles.
            </p>
          </div>

          {canCreateArticle && (
            <Link
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2"
              to="/doctor/articles/new"
            >
              New article
            </Link>
          )}
        </div>

        <div
          aria-label="Filter articles by status"
          className="mt-6 flex flex-wrap gap-2"
          role="group"
        >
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
                onClick={() => handleFilterChange(filter.value)}
                type="button"
              >
                {filter.label}
              </button>
            )
          })}
        </div>

        {loading && (
          <div
            className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center text-sm font-medium text-slate-600"
            role="status"
          >
            Loading your health articles…
          </div>
        )}

        {!loading && isDoctorNotApproved && (
          <section
            className="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-6 text-amber-950"
            role="alert"
          >
            <h2 className="text-lg font-semibold">Verification approval required</h2>
            <p className="mt-2 text-sm leading-6 text-amber-900">
              {error.message || 'Only approved Doctors can manage articles.'}
            </p>
            <Link
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2"
              to="/doctor/verification"
            >
              Go to verification
            </Link>
          </section>
        )}

        {!loading && (isAccountDisabled || isAuthError || isRoleForbidden) && (
          <section
            className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950"
            role="alert"
          >
            <h2 className="text-lg font-semibold">
              {isAccountDisabled
                ? 'Account disabled'
                : isRoleForbidden
                  ? 'Access restricted'
                  : 'Sign in required'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-rose-900">
              {error.message || 'You are not authorized to access doctor articles.'}
            </p>
            {isAuthError && (
              <Link
                className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960]"
                to="/login"
              >
                Go to login
              </Link>
            )}
          </section>
        )}

        {!loading && error && !isDoctorNotApproved && !isAccountDisabled && !isAuthError && !isRoleForbidden && (
          <section
            className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-950"
            role="alert"
          >
            <h2 className="text-lg font-semibold">
              {items.length > 0 ? 'We could not load more articles' : 'We could not load your articles'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-rose-900">{error.message}</p>
            <button
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2"
              onClick={items.length > 0 ? handleLoadMore : handleRetry}
              type="button"
            >
              Try again
            </button>
          </section>
        )}

        {!loading && !error && items.length === 0 && (
          <section className="mt-6 rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center">
            <h2 className="text-lg font-semibold text-[#0f2747]">
              {statusFilter ? 'No articles match this status' : 'No health articles yet'}
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              {statusFilter
                ? 'Try selecting a different status filter or view all of your articles.'
                : 'Your drafts, submissions, and published articles will appear here once created.'}
            </p>
            {statusFilter && (
              <button
                className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white px-4 py-2 text-sm font-semibold text-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2"
                onClick={() => handleFilterChange('')}
                type="button"
              >
                Show all articles
              </button>
            )}
          </section>
        )}

        {!loading && items.length > 0 && (
          <div className="mt-6 space-y-4">
            {items.map(article => {
              const titleText = article.title?.trim() ? article.title : 'Untitled draft'
              const timestampText = getRelevantTimestampText(article)
              const actionLabel = ACTION_LABELS[article.status] ?? 'View article'

              return (
                <article
                  className="rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs sm:p-6"
                  key={article.id}
                >
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <ArticleStatusBadge
                          lastEditedAfterPublishAt={article.lastEditedAfterPublishAt}
                          status={article.status}
                        />
                        <span className="inline-flex rounded-full bg-[#f8f6f1] px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-inset ring-[#d9d1c5]">
                          {formatLanguageLabel(article.language)}
                        </span>
                        <span className="text-xs font-medium text-slate-600">
                          {article.category ? article.category.nameEn : 'Uncategorized'}
                        </span>
                      </div>

                      <h2 className="mt-2.5 break-words text-xl font-semibold text-[#0f2747]">
                        {titleText}
                      </h2>

                      {timestampText && (
                        <p className="mt-1.5 text-xs text-slate-500">{timestampText}</p>
                      )}

                      {article.status === 'rejected' && article.rejectionReason && (
                        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-900">
                          <span className="font-semibold">Rejection feedback: </span>
                          <span className="break-words">{article.rejectionReason}</span>
                        </div>
                      )}
                    </div>

                    <div className="shrink-0">
                      <Link
                        className="inline-flex min-h-10 w-full items-center justify-center rounded-lg border border-[#0f2747]/25 bg-white px-4 py-2 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2 sm:w-auto"
                        to={`/doctor/articles/${article.id}`}
                      >
                        {actionLabel}
                      </Link>
                    </div>
                  </div>
                </article>
              )
            })}

            {hasMore && (
              <div className="flex flex-col items-center gap-2 pt-2">
                <button
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#0f2747]/25 bg-white px-5 py-2.5 text-sm font-semibold text-[#0f2747] hover:border-[#0f2747] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
                  disabled={loadingMore}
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
          </div>
        )}
      </main>

      <PublicFooter />
    </div>
  )
}
