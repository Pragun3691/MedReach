import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getAdminArticleCoverUrl,
  listAdminArticleModerationEvents,
  listAdminArticleRevisions,
} from '../lib/articleApi.js'
import { formatCoverBytes } from '../lib/articlePresentation.js'
import { ArticleCoverImage } from './ArticleCoverImage.jsx'
import { ArticleMarkdownRenderer } from './ArticleMarkdownRenderer.jsx'

const CHANGE_TYPE_LABELS = {
  submitted: 'Submitted for review',
  published_initial: 'Initial publication',
  published_edit: 'Published edit',
  archived_snapshot: 'Archived snapshot',
}

const EVENT_ACTION_LABELS = {
  submitted: 'Submitted',
  withdrawn: 'Withdrawn',
  approved: 'Approved',
  rejected: 'Rejected',
  archived: 'Archived',
  published_edit: 'Edited after publish',
}

const STATUS_LABELS = {
  draft: 'Draft',
  pending_review: 'Pending review',
  published: 'Published',
  rejected: 'Rejected',
  archived: 'Archived',
}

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

export function AdminArticleHistorySection({ articleId, refreshKey = 0, onAuthorizationError }) {
  const [revisionsOpen, setRevisionsOpen] = useState(false)
  const [eventsOpen, setEventsOpen] = useState(false)

  const [revisionsRetry, setRevisionsRetry] = useState(0)
  const [eventsRetry, setEventsRetry] = useState(0)

  const revisionsRequestKey = `${articleId}:${refreshKey}:${revisionsRetry}`
  const eventsRequestKey = `${articleId}:${refreshKey}:${eventsRetry}`

  const [revisionsState, setRevisionsState] = useState({ key: null, items: [], error: null })
  const [eventsState, setEventsState] = useState({ key: null, items: [], error: null })
  const [selectedRevisionNumber, setSelectedRevisionNumber] = useState(null)

  const isMountedRef = useRef(true)
  const revisionsReqIdRef = useRef(0)
  const eventsReqIdRef = useRef(0)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!revisionsOpen || !articleId) return undefined

    const controller = new AbortController()
    const requestId = revisionsReqIdRef.current + 1
    revisionsReqIdRef.current = requestId
    const targetKey = revisionsRequestKey

    listAdminArticleRevisions(articleId, controller.signal)
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || revisionsReqIdRef.current !== requestId) return
        const items = data.revisions ?? []
        setRevisionsState({ key: targetKey, items, error: null })
        setSelectedRevisionNumber(prev => (
          items.some(rev => rev.revisionNumber === prev) ? prev : null
        ))
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || revisionsReqIdRef.current !== requestId) return
        if (isAuthError(err)) {
          setRevisionsState({ key: targetKey, items: [], error: null })
          setEventsState({ key: null, items: [], error: null })
          onAuthorizationError?.(err)
          return
        }
        setRevisionsState({ key: targetKey, items: [], error: err })
      })

    return () => controller.abort()
  }, [articleId, onAuthorizationError, revisionsOpen, revisionsRequestKey])

  useEffect(() => {
    if (!eventsOpen || !articleId) return undefined

    const controller = new AbortController()
    const requestId = eventsReqIdRef.current + 1
    eventsReqIdRef.current = requestId
    const targetKey = eventsRequestKey

    listAdminArticleModerationEvents(articleId, controller.signal)
      .then(data => {
        if (!isMountedRef.current || controller.signal.aborted || eventsReqIdRef.current !== requestId) return
        setEventsState({ key: targetKey, items: data.events ?? [], error: null })
      })
      .catch(err => {
        if (!isMountedRef.current || err.name === 'AbortError' || controller.signal.aborted || eventsReqIdRef.current !== requestId) return
        if (isAuthError(err)) {
          setEventsState({ key: targetKey, items: [], error: null })
          setRevisionsState({ key: null, items: [], error: null })
          onAuthorizationError?.(err)
          return
        }
        setEventsState({ key: targetKey, items: [], error: err })
      })

    return () => controller.abort()
  }, [articleId, eventsOpen, eventsRequestKey, onAuthorizationError])

  const toggleRevisions = useCallback(() => {
    setRevisionsOpen(open => {
      if (!open) setRevisionsRetry(token => token + 1)
      return !open
    })
  }, [])

  const toggleEvents = useCallback(() => {
    setEventsOpen(open => {
      if (!open) setEventsRetry(token => token + 1)
      return !open
    })
  }, [])

  const retryRevisions = useCallback(() => {
    setRevisionsRetry(token => token + 1)
  }, [])

  const retryEvents = useCallback(() => {
    setEventsRetry(token => token + 1)
  }, [])

  const revisionsLoading = revisionsOpen && revisionsState.key !== revisionsRequestKey
  const revisionsError = revisionsState.key === revisionsRequestKey ? revisionsState.error : null
  const revisions = revisionsState.key === revisionsRequestKey ? revisionsState.items : []
  const selectedRevision = revisions.find(rev => rev.revisionNumber === selectedRevisionNumber) ?? null

  const eventsLoading = eventsOpen && eventsState.key !== eventsRequestKey
  const eventsError = eventsState.key === eventsRequestKey ? eventsState.error : null
  const events = eventsState.key === eventsRequestKey ? eventsState.items : []

  return (
    <div className="space-y-4 border-t border-slate-200 pt-5">
      <div className="rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/45">
        <button
          aria-controls="admin-revisions-panel"
          aria-expanded={revisionsOpen}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[#0f2747] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
          onClick={toggleRevisions}
          type="button"
        >
          <span>Revision history</span>
          <span className="text-xs font-medium text-[#2c7a68]">{revisionsOpen ? 'Hide' : 'Show'}</span>
        </button>

        {revisionsOpen && (
          <div className="border-t border-[#d9d1c5] bg-white p-4" id="admin-revisions-panel">
            {revisionsLoading && (
              <p className="text-sm text-slate-600" role="status">Loading revision history…</p>
            )}

            {!revisionsLoading && revisionsError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">
                <p>{revisionsError.message || 'Could not load revision history.'}</p>
                <button
                  className="mt-2 rounded-md bg-[#0f2747] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#173960]"
                  onClick={retryRevisions}
                  type="button"
                >
                  Try again
                </button>
              </div>
            )}

            {!revisionsLoading && !revisionsError && revisions.length === 0 && (
              <p className="text-sm text-slate-600">No saved revisions yet.</p>
            )}

            {!revisionsLoading && !revisionsError && revisions.length > 0 && (
              <div className="space-y-3">
                <ul className="space-y-2">
                  {revisions.map(rev => {
                    const isSelected = rev.revisionNumber === selectedRevisionNumber
                    return (
                      <li key={rev.revisionNumber}>
                        <button
                          aria-pressed={isSelected}
                          className={`w-full rounded-lg border p-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] ${
                            isSelected
                              ? 'border-[#0f2747] bg-[#f8f6f1] ring-1 ring-[#0f2747]'
                              : 'border-slate-200 bg-white hover:border-[#0f2747]/40'
                          }`}
                          onClick={() => setSelectedRevisionNumber(isSelected ? null : rev.revisionNumber)}
                          type="button"
                        >
                          <span className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[#0f2747]">
                              Revision #{rev.revisionNumber} · v{rev.articleVersion}
                            </span>
                            <span className="text-xs font-medium text-[#2c7a68]">
                              {CHANGE_TYPE_LABELS[rev.changeType] ?? rev.changeType}
                            </span>
                          </span>
                          <span className="mt-1 block break-words text-xs text-slate-600">
                            {rev.createdByName} · {formatIstDateTime(rev.createdAt)} · {rev.category?.nameEn ?? 'Uncategorized'} · {rev.language === 'hi' ? 'Hindi' : 'English'}
                          </span>
                          <span className="mt-1 block break-words text-xs font-medium text-slate-800">
                            {rev.title?.trim() || 'Untitled'}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>

                {selectedRevision && (
                  <section
                    aria-label={`Historical snapshot revision ${selectedRevision.revisionNumber}`}
                    className="rounded-xl border border-slate-300 bg-slate-50 p-4"
                    data-testid="historical-revision-snapshot"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Historical snapshot — Revision #{selectedRevision.revisionNumber} (Read-only)
                    </p>
                    <h3 className="mt-2 break-words text-lg font-semibold text-[#0f2747]">
                      {selectedRevision.title?.trim() || 'Untitled'}
                    </h3>
                    {selectedRevision.summary && (
                      <p className="mt-1.5 break-words text-sm text-slate-600">{selectedRevision.summary}</p>
                    )}
                    {selectedRevision.hasCoverImage && (
                      <div className="mt-3 rounded-lg border border-[#d9d1c5] bg-white p-3" data-testid="historical-revision-cover">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                          <ArticleCoverImage
                            alt={selectedRevision.coverImageAlt || selectedRevision.title || 'Historical revision cover'}
                            containerClassName="h-28 w-44 shrink-0 overflow-hidden rounded-md border border-[#d9d1c5] bg-[#f8f6f1]"
                            fallback={(
                              <div
                                className="flex h-28 w-44 shrink-0 items-center justify-center rounded-md border border-[#d9d1c5] bg-[#f8f6f1] p-2 text-center text-xs text-slate-500"
                                data-testid="historical-revision-cover-fallback"
                              >
                                Historical cover image could not be loaded.
                              </div>
                            )}
                            hasCoverImage={Boolean(selectedRevision.hasCoverImage)}
                            imageKey={`admin-rev:${articleId}:${selectedRevision.revisionNumber}`}
                            src={getAdminArticleCoverUrl(articleId, { revisionNumber: selectedRevision.revisionNumber })}
                            testId="historical-revision-cover-image"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5 text-xs text-slate-700">
                            <div className="flex flex-wrap gap-2">
                              {selectedRevision.coverImageMime && (
                                <span className="rounded bg-[#f8f6f1] px-2 py-0.5 font-medium ring-1 ring-slate-200">
                                  {selectedRevision.coverImageMime}
                                </span>
                              )}
                              {formatCoverBytes(selectedRevision.coverImageSizeBytes) && (
                                <span className="rounded bg-[#f8f6f1] px-2 py-0.5 font-medium ring-1 ring-slate-200">
                                  {formatCoverBytes(selectedRevision.coverImageSizeBytes)}
                                </span>
                              )}
                            </div>
                            <p className="break-words text-xs text-slate-700">
                              <span className="font-semibold">Alternative text: </span>
                              {selectedRevision.coverImageAlt || 'None provided'}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="mt-3 overflow-x-auto border-t border-slate-200 pt-3">
                      <ArticleMarkdownRenderer markdown={selectedRevision.bodyMarkdown ?? ''} />
                    </div>
                  </section>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/45">
        <button
          aria-controls="admin-moderation-events-panel"
          aria-expanded={eventsOpen}
          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[#0f2747] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68]"
          onClick={toggleEvents}
          type="button"
        >
          <span>Moderation events</span>
          <span className="text-xs font-medium text-[#2c7a68]">{eventsOpen ? 'Hide' : 'Show'}</span>
        </button>

        {eventsOpen && (
          <div className="border-t border-[#d9d1c5] bg-white p-4" id="admin-moderation-events-panel">
            {eventsLoading && (
              <p className="text-sm text-slate-600" role="status">Loading moderation events…</p>
            )}

            {!eventsLoading && eventsError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">
                <p>{eventsError.message || 'Could not load moderation events.'}</p>
                <button
                  className="mt-2 rounded-md bg-[#0f2747] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#173960]"
                  onClick={retryEvents}
                  type="button"
                >
                  Try again
                </button>
              </div>
            )}

            {!eventsLoading && !eventsError && events.length === 0 && (
              <p className="text-sm text-slate-600">No moderation events recorded yet.</p>
            )}

            {!eventsLoading && !eventsError && events.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs text-slate-500">Events are listed newest first.</p>
                <ol className="space-y-2.5">
                  {events.map((event, index) => (
                    <li
                      className="rounded-lg border border-slate-200 bg-white p-3 text-sm"
                      key={`${event.createdAt}-${event.action}-${event.revisionNumber}-${index}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#0f2747]">
                          {EVENT_ACTION_LABELS[event.action] ?? event.action}
                        </span>
                        <span className="text-xs text-slate-500">
                          Revision #{event.revisionNumber} · {formatIstDateTime(event.createdAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-700">
                        {STATUS_LABELS[event.fromStatus] ?? event.fromStatus} &rarr;{' '}
                        {STATUS_LABELS[event.toStatus] ?? event.toStatus} ·{' '}
                        {event.actorName} ({event.actorRole})
                      </p>
                      {event.reason && (
                        <p className="mt-1.5 break-words rounded bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800">
                          <span className="font-semibold">Reason: </span>
                          {event.reason}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
