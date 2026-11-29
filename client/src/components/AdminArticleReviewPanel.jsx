import { useCallback, useEffect, useRef, useState } from 'react'
import {
  approveAdminArticle,
  archiveAdminArticle,
  getAdminArticle,
  getAdminArticleCoverUrl,
  rejectAdminArticle,
} from '../lib/articleApi.js'
import { formatCoverBytes } from '../lib/articlePresentation.js'
import { validateModerationReason } from '../lib/articleValidation.js'
import { verificationLabels } from '../lib/verification.js'
import { AdminArticleHistorySection } from './AdminArticleHistorySection.jsx'
import { AdminModerationReasonDialog } from './AdminModerationReasonDialog.jsx'
import { ArticleConfirmDialog } from './ArticleConfirmDialog.jsx'
import { ArticleCoverImage } from './ArticleCoverImage.jsx'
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

function formatModerationErrorMessage(err) {
  const base = err?.message || 'Moderation action failed.'
  if (err?.status) return base
  return `${base} The moderation status may have changed on the server — reload this article to verify its latest state before retrying.`
}

export function AdminArticleReviewPanel({
  articleId,
  authGeneration = 0,
  onAuthorizationError,
  onModerationSuccess,
  refreshToken = 0,
}) {
  const [reloadToken, setReloadToken] = useState(0)
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0)
  const requestKey = articleId ? `${articleId}:${reloadToken}:${refreshToken}` : null
  const [detailState, setDetailState] = useState({ key: null, article: null, error: null })

  const [dialogMode, setDialogMode] = useState(null) // 'approve' | 'reject' | 'archive' | null
  const [reasonInput, setReasonInput] = useState('')
  const [reasonValidationError, setReasonValidationError] = useState('')
  const [mutationPending, setMutationPending] = useState(false)
  const [actionError, setActionError] = useState(null)

  const isMountedRef = useRef(true)
  const mutatingRef = useRef(false)
  const activeOperationIdRef = useRef(0)
  const activeRequestIdRef = useRef(0)
  const currentArticleRef = useRef(null)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    currentArticleRef.current = detailState.key === requestKey ? detailState.article : null
  }, [detailState, requestKey])

  useEffect(() => {
    if (!articleId) return undefined

    const controller = new AbortController()
    const requestId = activeRequestIdRef.current + 1
    activeRequestIdRef.current = requestId
    const targetKey = requestKey
    const startAuthGeneration = authGeneration

    getAdminArticle(articleId, controller.signal)
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        currentArticleRef.current = data.article
        setDetailState({ key: targetKey, article: data.article, error: null })
        setActionError(null)
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || activeRequestIdRef.current !== requestId) return
        if (isAuthError(err)) {
          currentArticleRef.current = null
          setDetailState({ key: targetKey, article: null, error: null })
          onAuthorizationError?.(err, startAuthGeneration)
          return
        }
        currentArticleRef.current = null
        setDetailState({ key: targetKey, article: null, error: err })
      })

    return () => controller.abort()
  }, [articleId, authGeneration, onAuthorizationError, refreshToken, reloadToken, requestKey])

  const handleRetry = useCallback(() => {
    setActionError(null)
    setReloadToken(token => token + 1)
  }, [])

  const openDialog = useCallback(mode => {
    if (mutatingRef.current) return
    setActionError(null)
    setReasonValidationError('')
    setDialogMode(mode)
  }, [])

  const closeDialog = useCallback(() => {
    if (mutatingRef.current) return
    setDialogMode(null)
    setReasonValidationError('')
  }, [])

  const runModerationMutation = useCallback(async mode => {
    const targetArticle = currentArticleRef.current
    if (mutatingRef.current || !targetArticle) return

    let trimmedReason = ''
    if (mode === 'reject' || mode === 'archive') {
      const check = validateModerationReason(reasonInput)
      if (!check.isValid) {
        setReasonValidationError(check.error)
        return
      }
      trimmedReason = check.trimmed
    }

    const opId = activeOperationIdRef.current + 1
    activeOperationIdRef.current = opId
    const startAuthGeneration = authGeneration
    mutatingRef.current = true
    setMutationPending(true)
    setReasonValidationError('')
    setActionError(null)

    try {
      let result
      if (mode === 'approve') {
        result = await approveAdminArticle(targetArticle.id, targetArticle.version)
      } else if (mode === 'reject') {
        result = await rejectAdminArticle(targetArticle.id, {
          version: targetArticle.version,
          reason: trimmedReason,
        })
      } else {
        result = await archiveAdminArticle(targetArticle.id, {
          version: targetArticle.version,
          reason: trimmedReason,
        })
      }

      const updated = result.article
      const panelActive = isMountedRef.current && activeOperationIdRef.current === opId
      onModerationSuccess?.({ article: updated, action: mode, panelActive, authGeneration: startAuthGeneration })
      if (!panelActive) return
      currentArticleRef.current = updated
      setDetailState({ key: requestKey, article: updated, error: null })
      setDialogMode(null)
      setReasonInput('')
      setHistoryRefreshKey(key => key + 1)
    } catch (err) {
      if (!isMountedRef.current || activeOperationIdRef.current !== opId) return

      if (isAuthError(err)) {
        currentArticleRef.current = null
        setDetailState({ key: requestKey, article: null, error: null })
        setDialogMode(null)
        onAuthorizationError?.(err, startAuthGeneration)
        return
      }

      if (err?.status === 404 || err?.code === 'ARTICLE_NOT_FOUND') {
        currentArticleRef.current = null
        setDialogMode(null)
        setDetailState({ key: requestKey, article: null, error: err })
        return
      }

      if (err?.code === 'ARTICLE_CONFLICT' || err?.status === 409) {
        setDialogMode(null)
        setActionError(err)
        return
      }

      setActionError(Object.assign(new Error(formatModerationErrorMessage(err)), {
        code: err?.code,
        status: err?.status,
      }))
    } finally {
      if (activeOperationIdRef.current === opId) {
        mutatingRef.current = false
        if (isMountedRef.current) setMutationPending(false)
      }
    }
  }, [authGeneration, onAuthorizationError, onModerationSuccess, reasonInput, requestKey])

  const handleHistoryAuthorizationError = useCallback(
    err => onAuthorizationError?.(err, authGeneration),
    [authGeneration, onAuthorizationError],
  )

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
  const canModeratePending = article?.status === 'pending_review'
  const canArchivePublished = article?.status === 'published'
  const isConflict = actionError?.code === 'ARTICLE_CONFLICT'
  const isDoctorUnavailable = actionError?.code === 'DOCTOR_UNAVAILABLE'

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
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <ArticleStatusBadge
                  lastEditedAfterPublishAt={article.lastEditedAfterPublishAt}
                  status={article.status}
                />
                <span className="text-xs font-medium text-slate-500">Version {article.version}</span>
              </div>

              {(canModeratePending || canArchivePublished) && (
                <div className="flex flex-wrap gap-2">
                  {canModeratePending && (
                    <>
                      <button
                        className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#2c7a68] px-4 py-2 text-sm font-semibold text-white hover:bg-[#236354] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-wait disabled:opacity-60"
                        disabled={mutationPending}
                        onClick={() => openDialog('approve')}
                        type="button"
                      >
                        Approve
                      </button>
                      <button
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-wait disabled:opacity-60"
                        disabled={mutationPending}
                        onClick={() => openDialog('reject')}
                        type="button"
                      >
                        Reject
                      </button>
                    </>
                  )}
                  {canArchivePublished && (
                    <button
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-wait disabled:opacity-60"
                      disabled={mutationPending}
                      onClick={() => openDialog('archive')}
                      type="button"
                    >
                      Archive
                    </button>
                  )}
                </div>
              )}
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

          {article.hasCoverImage && (
            <div className="rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/45 p-4" data-testid="admin-current-cover">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Cover image</p>
              <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
                <ArticleCoverImage
                  alt={article.coverImageAlt || article.title || 'Article cover image'}
                  containerClassName="h-32 w-48 shrink-0 overflow-hidden rounded-lg border border-[#d9d1c5] bg-white"
                  fallback={(
                    <div
                      className="flex h-32 w-48 shrink-0 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white p-3 text-center text-xs text-slate-500"
                      data-testid="admin-current-cover-fallback"
                    >
                      Cover image could not be loaded.
                    </div>
                  )}
                  hasCoverImage={Boolean(article.hasCoverImage)}
                  imageKey={`admin-current:${article.id}:${article.version}`}
                  src={getAdminArticleCoverUrl(article.id)}
                  testId="admin-current-cover-image"
                />
                <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-700">
                  <div className="flex flex-wrap gap-2">
                    {article.coverImageMime && (
                      <span className="rounded bg-white px-2 py-0.5 font-medium ring-1 ring-slate-200">
                        {article.coverImageMime}
                      </span>
                    )}
                    {formatCoverBytes(article.coverImageSizeBytes) && (
                      <span className="rounded bg-white px-2 py-0.5 font-medium ring-1 ring-slate-200">
                        {formatCoverBytes(article.coverImageSizeBytes)}
                      </span>
                    )}
                  </div>
                  <p className="break-words text-sm text-slate-700">
                    <span className="font-semibold">Alternative text: </span>
                    {article.coverImageAlt || 'None provided'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {actionError && !dialogMode && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-950" role="alert">
              <p className="font-semibold">
                {isDoctorUnavailable
                  ? 'Author eligibility conflict'
                  : isConflict
                    ? 'Article state conflict'
                    : 'Moderation action could not be completed'}
              </p>
              <p className="mt-1 text-rose-900">{actionError.message}</p>
              {(isConflict || isDoctorUnavailable || !actionError.status) && (
                <button
                  className="mt-3 inline-flex min-h-9 items-center justify-center rounded-lg bg-[#0f2747] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#173960]"
                  onClick={handleRetry}
                  type="button"
                >
                  Reload latest article
                </button>
              )}
            </div>
          )}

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

          <AdminArticleHistorySection
            articleId={article.id}
            onAuthorizationError={handleHistoryAuthorizationError}
            refreshKey={historyRefreshKey}
          />
        </div>
      )}

      <ArticleConfirmDialog
        cancelLabel="Cancel"
        confirmLabel="Approve & publish"
        confirmTone="primary"
        description="Approving makes this article publicly accessible on Health Hub, subject to the author's active doctor eligibility."
        error={dialogMode === 'approve' ? (actionError?.message ?? '') : ''}
        eyebrow="Publish article"
        onClose={closeDialog}
        onConfirm={() => runModerationMutation('approve')}
        open={dialogMode === 'approve'}
        pending={mutationPending}
        title="Approve and publish this article?"
      />

      <AdminModerationReasonDialog
        confirmLabel={dialogMode === 'archive' ? 'Archive article' : 'Reject article'}
        description={
          dialogMode === 'archive'
            ? 'Archiving a published article permanently removes it from public listings and marks it read-only.'
            : 'Provide clear feedback explaining what needs to be revised. The Doctor can revise and resubmit the article.'
        }
        eyebrow={dialogMode === 'archive' ? 'Permanent archival' : 'Request revision'}
        onClose={closeDialog}
        onConfirm={() => runModerationMutation(dialogMode)}
        onReasonChange={value => {
          setReasonInput(value)
          if (reasonValidationError) setReasonValidationError('')
        }}
        open={dialogMode === 'reject' || dialogMode === 'archive'}
        pending={mutationPending}
        reason={reasonInput}
        reasonLabel={dialogMode === 'archive' ? 'Archive reason (required)' : 'Rejection reason (required)'}
        reasonPlaceholder={
          dialogMode === 'archive'
            ? 'Explain why this published article is being archived'
            : 'Explain what the Doctor should revise before resubmitting'
        }
        serverError={dialogMode === 'reject' || dialogMode === 'archive' ? (actionError?.message ?? '') : ''}
        title={dialogMode === 'archive' ? 'Archive published article?' : 'Reject article submission?'}
        validationError={reasonValidationError}
      />
    </section>
  )
}
