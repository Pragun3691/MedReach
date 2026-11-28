import { useCallback, useEffect, useRef, useState } from 'react'
import { getAdminArticle } from '../lib/articleApi.js'
import { verificationLabels } from '../lib/verification.js'
import { ArticleMarkdownRenderer } from './ArticleMarkdownRenderer.jsx'
import { ArticleStatusBadge } from './ArticleStatusBadge.jsx'

function formatIstDateTime(value) {
  if (!value) return null
  return `${new Date(value).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  })} IST`
}

function isAuthError(err) {
  return (
    err?.status === 401
    || err?.status === 403
    || err?.code === 'ACCOUNT_DISABLED'
    || err?.code === 'ROLE_FORBIDDEN'
    || err?.code === 'AUTHENTICATION_REQUIRED'
  )
}

export function AdminArticleReviewPanel({ articleId, onAuthorizationError }) {
  const [reloadToken, setReloadToken] = useState(0)
  const requestKey = articleId ? `${articleId}:${reloadToken}` : null
  const [detailState, setDetailState] = useState({ key: null, article: null, error: null })
  const activeRequestIdRef = useRef(0)

  useEffect(() => {
    if (!articleId) return undefined

    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetKey = requestKey

    getAdminArticle(articleId, controller.signal)
      .then(data => {
        if (controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        setDetailState({ key: targetKey, article: data.article, error: null })
      })
      .catch(err => {
        if (err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (isAuthError(err)) {
          setDetailState({ key: targetKey, article: null, error: null })
          onAuthorizationError?.(err)
          return
        }
        setDetailState({ key: targetKey, article: null, error: err })
      })

    return () => controller.abort()
  }, [articleId, onAuthorizationError, reloadToken, requestKey])

  const handleRetry = useCallback(() => {
    setReloadToken(token => token + 1)
  }, [])

  if (!articleId) {
    return (
      <section className="rounded-2xl border border-[#d9d1c5] bg-white p-8 text-center shadow-xs">
        <h2 className="text-lg font-semibold text-[#0f2747]">Article review</h2>
        <p className="mt-2 text-sm text-slate-600">
          Select an article from the moderation queue to inspect its full content and author details.
        </p>
      </section>
    )
  }

  const loading = detailState.key !== requestKey
  const error = detailState.key === requestKey ? detailState.error : null
  const article = detailState.key === requestKey ? detailState.article : null
  const isNotFound = error?.status === 404 || error?.code === 'ARTICLE_NOT_FOUND'

  return (
    <section
      aria-labelledby="admin-article-review-heading"
      className="min-w-0 rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs sm:p-6"
    >
      {loading && (
        <div className="py-8 text-center text-sm font-medium text-slate-600" role="status">
          <h2 className="sr-only" id="admin-article-review-heading">Article review</h2>
          Loading article details…
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-5 text-rose-950" role="alert">
          <h2 className="text-base font-semibold" id="admin-article-review-heading">
            {isNotFound ? 'Article not found' : 'Could not load article details'}
          </h2>
          <p className="mt-1.5 text-sm text-rose-900">{error.message || 'Unable to load article details.'}</p>
          {!isNotFound && (
            <button
              className="mt-4 inline-flex min-h-10 items-center justify-center rounded-lg bg-[#0f2747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
              onClick={handleRetry}
              type="button"
            >
              Try again
            </button>
          )}
        </div>
      )}

      {!loading && !error && article && (
        <div className="space-y-6">
          <div className="border-b border-slate-200 pb-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <ArticleStatusBadge
                lastEditedAfterPublishAt={article.lastEditedAfterPublishAt}
                status={article.status}
              />
              <span className="text-xs font-medium text-slate-500">Version {article.version}</span>
            </div>

            <h2
              className="mt-3 break-words text-2xl font-semibold tracking-tight text-[#0f2747]"
              id="admin-article-review-heading"
            >
              {article.title?.trim() || 'Untitled draft'}
            </h2>

            {article.summary && (
              <p className="mt-2 break-words text-sm leading-6 text-slate-600">{article.summary}</p>
            )}
          </div>

          <div
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-950"
            role="note"
          >
            <strong className="font-semibold">Editorial review notice: </strong>
            Admin moderation checks editorial readiness and platform guidelines; approval or publication is not a guarantee of clinical or medical accuracy.
          </div>

          <dl className="grid gap-3 rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/60 p-4 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Author</dt>
              <dd className="mt-0.5 break-words font-medium text-slate-900">
                {article.author?.fullName || 'Unknown Doctor'}
                {article.author?.qualification ? ` · ${article.author.qualification}` : ''}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Author status</dt>
              <dd className="mt-0.5 break-words text-slate-800">
                {typeof article.author?.isEnabled === 'boolean'
                  ? (article.author.isEnabled ? 'Enabled' : 'Disabled')
                  : 'Status unavailable'}
                {' · '}
                {verificationLabels[article.author?.verificationStatus] ?? article.author?.verificationStatus ?? 'Unknown'}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Category</dt>
              <dd className="mt-0.5 text-slate-800">
                {article.category ? `${article.category.nameEn} (${article.category.nameHi})` : 'Uncategorized'}
              </dd>
            </div>

            <div className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Language</dt>
              <dd className="mt-0.5 text-slate-800">
                {article.language === 'hi' ? 'Hindi (hi)' : 'English (en)'}
              </dd>
            </div>

            {article.submittedAt && (
              <div className="min-w-0">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Submitted</dt>
                <dd className="mt-0.5 text-slate-800">{formatIstDateTime(article.submittedAt)}</dd>
              </div>
            )}

            {article.publishedAt && (
              <div className="min-w-0">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Published</dt>
                <dd className="mt-0.5 text-slate-800">{formatIstDateTime(article.publishedAt)}</dd>
              </div>
            )}

            {article.lastEditedAfterPublishAt && (
              <div className="min-w-0">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Edited after publish</dt>
                <dd className="mt-0.5 text-slate-800">{formatIstDateTime(article.lastEditedAfterPublishAt)}</dd>
              </div>
            )}

            {article.archivedAt && (
              <div className="min-w-0">
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Archived</dt>
                <dd className="mt-0.5 text-slate-800">{formatIstDateTime(article.archivedAt)}</dd>
              </div>
            )}

            <div className="min-w-0">
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Last updated</dt>
              <dd className="mt-0.5 text-slate-800">{formatIstDateTime(article.updatedAt)}</dd>
            </div>
          </dl>

          {article.rejectionReason && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-950">
              <p className="font-semibold text-rose-900">Rejection reason</p>
              <p className="mt-1 break-words text-rose-800">{article.rejectionReason}</p>
            </div>
          )}

          {article.archiveReason && (
            <div className="rounded-xl border border-slate-300 bg-slate-100 p-4 text-sm text-slate-900">
              <p className="font-semibold">Archive reason</p>
              <p className="mt-1 break-words text-slate-800">{article.archiveReason}</p>
            </div>
          )}

          <div className="min-w-0 overflow-x-auto border-t border-slate-200 pt-5" data-testid="admin-article-body">
            {article.bodyMarkdown?.trim() ? (
              <ArticleMarkdownRenderer markdown={article.bodyMarkdown} />
            ) : (
              <p className="text-sm text-slate-500">No Markdown content yet.</p>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
