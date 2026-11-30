import { useCallback, useEffect, useRef, useState } from 'react'
import { getDoctorArticleCoverUrl } from '../lib/articleApi.js'
import {
  unicodeLength,
  validateCoverImageAlt,
  validateCoverImageFile,
} from '../lib/articleValidation.js'

function formatBytes(sizeBytes) {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return null
  if (sizeBytes < 1024) return `${sizeBytes} B`
  if (sizeBytes < 1024 * 1024) return `${(sizeBytes / 1024).toFixed(1)} KB`
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
}

export function DoctorArticleCoverSection({
  article,
  isNewMode,
  isEditable,
  isPublished,
  coverImageAlt,
  coverImageAltError,
  onCoverImageAltChange,
  pendingAction,
  staleLock = false,
  onUploadCover,
  onRequestRemoveCover,
}) {
  const [selectedFile, setSelectedFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState(null)
  const [pendingAlt, setPendingAlt] = useState('')
  const [selectionError, setSelectionError] = useState(null)
  const [failedPreviewKey, setFailedPreviewKey] = useState(null)

  const fileInputRef = useRef(null)
  const previewUrlRef = useRef(null)
  const mountedRef = useRef(true)

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current && typeof URL?.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrlRef.current)
    }
    previewUrlRef.current = null
  }, [])

  const clearSelection = useCallback(() => {
    revokePreviewUrl()
    setSelectedFile(null)
    setPreviewUrl(null)
    setPendingAlt('')
    setSelectionError(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [revokePreviewUrl])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      revokePreviewUrl()
    }
  }, [revokePreviewUrl])

  const previewKey = article ? `${article.id}:${article.version}` : null
  const savedPreviewFailed = Boolean(previewKey && failedPreviewKey === previewKey)
  const controlsDisabled = Boolean(pendingAction) || staleLock
  const pendingAltValidation = validateCoverImageAlt(pendingAlt)
  const pendingAltCount = unicodeLength(pendingAlt.trim())
  const savedAltCount = unicodeLength((coverImageAlt ?? '').trim())

  function handleFileChange(event) {
    const file = event.target.files?.[0] ?? null
    if (!file) {
      clearSelection()
      return
    }

    const validation = validateCoverImageFile(file)
    revokePreviewUrl()
    if (!validation.isValid) {
      setSelectedFile(null)
      setPreviewUrl(null)
      setPendingAlt('')
      setSelectionError(validation.error)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
      return
    }

    const nextUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(file) : null
    previewUrlRef.current = nextUrl
    setSelectedFile(file)
    setPreviewUrl(nextUrl)
    // Never reuse the previous image's alt text for an unrelated replacement image.
    setPendingAlt('')
    setSelectionError(null)
  }

  async function handleUploadClick() {
    if (!selectedFile || controlsDisabled) return
    const fileValidation = validateCoverImageFile(selectedFile)
    if (!fileValidation.isValid) {
      setSelectionError(fileValidation.error)
      return
    }
    const altValidation = validateCoverImageAlt(pendingAlt)
    if (!altValidation.isValid) {
      setSelectionError(altValidation.error)
      return
    }

    setSelectionError(null)
    const succeeded = await onUploadCover({
      file: selectedFile,
      coverImageAlt: altValidation.trimmed,
    })
    if (succeeded && mountedRef.current) {
      clearSelection()
    }
  }

  return (
    <section
      aria-labelledby="article-cover-heading"
      className="rounded-2xl border border-[#d9d1c5] bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold text-[#0f2747]" id="article-cover-heading">
            Cover Image (optional)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Accepted formats: JPEG, PNG, or WebP. Maximum size: 2 MiB. Server-side validation is authoritative.
          </p>
        </div>
      </div>

      {isNewMode || !article ? (
        <div className="mt-4 rounded-xl border border-[#d9d1c5] bg-[#f8f6f1] p-4 text-sm text-slate-700" role="note">
          Save this article as a draft first before uploading a cover image.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {isPublished && isEditable && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950" role="note">
              Cover changes on a published article become publicly visible immediately.
            </p>
          )}

          {article.hasCoverImage ? (
            <div className="rounded-xl border border-[#d9d1c5] bg-[#f8f6f1]/45 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Current saved cover
              </p>
              <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start">
                {!savedPreviewFailed ? (
                  <img
                    alt={article.coverImageAlt || article.title || 'Article cover image'}
                    className="h-32 w-48 shrink-0 rounded-lg border border-[#d9d1c5] bg-white object-cover"
                    data-testid="saved-cover-preview"
                    onError={() => setFailedPreviewKey(previewKey)}
                    src={getDoctorArticleCoverUrl(article.id, article.version)}
                  />
                ) : (
                  <div
                    className="flex h-32 w-48 shrink-0 items-center justify-center rounded-lg border border-[#d9d1c5] bg-white p-3 text-center text-xs text-slate-500"
                    data-testid="saved-cover-fallback"
                  >
                    Saved cover preview could not be loaded.
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-2 text-xs text-slate-600">
                  <div className="flex flex-wrap gap-2">
                    {article.coverImageMime && (
                      <span className="rounded bg-white px-2 py-0.5 font-medium text-slate-700 ring-1 ring-slate-200">
                        {article.coverImageMime}
                      </span>
                    )}
                    {formatBytes(article.coverImageSizeBytes) && (
                      <span className="rounded bg-white px-2 py-0.5 font-medium text-slate-700 ring-1 ring-slate-200">
                        {formatBytes(article.coverImageSizeBytes)}
                      </span>
                    )}
                  </div>
                  {!isEditable && (
                    <p className="text-sm text-slate-700">
                      <span className="font-semibold">Alternative text: </span>
                      {article.coverImageAlt || 'None provided'}
                    </p>
                  )}
                </div>
              </div>

              {isEditable && !selectedFile && (
                <div className="mt-4 space-y-3 border-t border-[#d9d1c5] pt-4">
                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-cover-alt">
                        Cover alternative text (optional)
                      </label>
                      <span className="text-xs text-slate-500">{savedAltCount} / 200</span>
                    </div>
                    <input
                      aria-describedby={coverImageAltError ? 'article-cover-alt-error' : undefined}
                      aria-invalid={Boolean(coverImageAltError)}
                      className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20 disabled:bg-slate-100"
                      disabled={controlsDisabled}
                      id="article-cover-alt"
                      onChange={event => onCoverImageAltChange(event.target.value)}
                      placeholder="Describe the image for screen readers (saved with article changes)"
                      type="text"
                      value={coverImageAlt}
                    />
                    {coverImageAltError && (
                      <p className="mt-1 text-xs font-medium text-rose-700" id="article-cover-alt-error" role="alert">
                        {coverImageAltError}
                      </p>
                    )}
                  </div>

                  <div>
                    <button
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={controlsDisabled}
                      onClick={onRequestRemoveCover}
                      type="button"
                    >
                      {pendingAction === 'cover-remove' ? 'Removing cover…' : 'Remove cover'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-600">No cover image attached.</p>
          )}

          {isEditable && (
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-semibold text-slate-800" htmlFor="article-cover-file">
                  {article.hasCoverImage ? 'Choose a replacement cover image' : 'Choose a cover image'}
                </label>
                <input
                  accept="image/jpeg,image/png,image/webp"
                  className="mt-1.5 block w-full text-sm text-slate-700 file:mr-4 file:min-h-10 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-4 file:py-2 file:text-sm file:font-semibold file:text-[#0f2747] hover:file:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:opacity-60"
                  disabled={controlsDisabled}
                  id="article-cover-file"
                  onChange={handleFileChange}
                  ref={fileInputRef}
                  type="file"
                />
              </div>

              {selectionError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800" role="alert">
                  {selectionError}
                </p>
              )}

              {selectedFile && (
                <div className="space-y-4 rounded-xl border border-[#2c7a68]/30 bg-[#f8f6f1] p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#2c7a68]">
                    Selected image preview
                  </p>
                  {article.hasCoverImage && (
                    <p className="text-xs text-slate-600">
                      Uploading a replacement replaces the previous cover and any unsaved alternative text.
                    </p>
                  )}
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    {previewUrl && (
                      <img
                        alt="Selected cover preview"
                        className="h-32 w-48 shrink-0 rounded-lg border border-[#d9d1c5] bg-white object-cover"
                        data-testid="selected-cover-preview"
                        src={previewUrl}
                      />
                    )}
                    <div className="min-w-0 flex-1 space-y-1 text-xs text-slate-700">
                      <p className="truncate font-semibold">{selectedFile.name}</p>
                      <p>
                        {selectedFile.type}
                        {formatBytes(selectedFile.size) ? ` · ${formatBytes(selectedFile.size)}` : ''}
                      </p>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <label className="block text-sm font-semibold text-slate-800" htmlFor="article-cover-pending-alt">
                        Alternative text for new image (optional)
                      </label>
                      <span className="text-xs text-slate-500">{pendingAltCount} / 200</span>
                    </div>
                    <input
                      aria-invalid={!pendingAltValidation.isValid}
                      className="mt-1.5 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[#2c7a68] focus:ring-2 focus:ring-[#2c7a68]/20 disabled:bg-slate-100"
                      disabled={controlsDisabled}
                      id="article-cover-pending-alt"
                      onChange={event => {
                        setPendingAlt(event.target.value)
                        setSelectionError(null)
                      }}
                      placeholder="Describe the new image for screen readers"
                      type="text"
                      value={pendingAlt}
                    />
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#2c7a68] px-4 py-2 text-sm font-semibold text-white hover:bg-[#236354] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:cursor-not-allowed disabled:opacity-60"
                      disabled={controlsDisabled}
                      onClick={handleUploadClick}
                      type="button"
                    >
                      {pendingAction === 'cover-upload'
                        ? 'Uploading…'
                        : article.hasCoverImage
                          ? 'Replace cover'
                          : 'Upload cover'}
                    </button>
                    <button
                      className="inline-flex min-h-10 items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2c7a68] disabled:opacity-60"
                      disabled={Boolean(pendingAction)}
                      onClick={clearSelection}
                      type="button"
                    >
                      Cancel selection
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
