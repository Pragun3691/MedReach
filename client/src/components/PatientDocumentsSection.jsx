import { useCallback, useEffect, useRef, useState } from 'react'
import { useLanguage } from '../hooks/useLanguage.js'
import {
  deleteMyDocument,
  downloadMyDocument,
  listMyDocuments,
  uploadMyDocument,
} from '../lib/api.js'

const maxFileBytes = 2 * 1024 * 1024
const maxPatientBytes = 20 * 1024 * 1024
const allowedMimeTypes = new Set(['application/pdf', 'image/jpeg', 'image/png'])
const allowedExtensions = ['.pdf', '.jpg', '.jpeg', '.png']

function formatStorageSize(bytes, locale) {
  if (!bytes) {
    return `${new Intl.NumberFormat(locale).format(0)} KiB`
  }
  if (bytes >= 1024 * 1024) {
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(bytes / (1024 * 1024))} MiB`
  }
  const kib = bytes / 1024
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: kib < 10 ? 2 : 1 }).format(kib)} KiB`
}

function formatDate(value, locale) {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
}

function typeLabel(mimeType) {
  if (mimeType === 'application/pdf') return 'PDF'
  if (mimeType === 'image/jpeg') return 'JPEG'
  if (mimeType === 'image/png') return 'PNG'
  return mimeType
}

function DocumentTypeIcon({ mimeType }) {
  const isPdf = mimeType === 'application/pdf'
  return (
    <span
      aria-hidden="true"
      className={`grid size-10 shrink-0 place-items-center rounded-xl border ${isPdf ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-[#CFE3DC] bg-[#E4EFE9] text-[#174E43]'}`}
    >
      {isPdf ? (
        <svg className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M14 2v6h6M8 13h8M8 17h5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ) : (
        <svg className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24">
          <rect height="18" rx="2" width="18" x="3" y="3" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="m21 15-5-5L5 21" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  )
}

function isSupportedFile(file) {
  if (file.type && allowedMimeTypes.has(file.type.toLowerCase())) return true
  const lowerName = (file.name || '').toLowerCase()
  return allowedExtensions.some(ext => lowerName.endsWith(ext))
}

function mapUploadError(error) {
  if (error.status === 401 || error.status === 403) return { key: 'accountProfile.documentsSessionExpired' }
  if (error.status === 429 || error.code === 'TOO_MANY_CONCURRENT_UPLOADS') return { key: 'accountProfile.documentsTooManyConcurrent' }
  if (error.code === 'DOCUMENT_COUNT_LIMIT_EXCEEDED' || error.code === 'PATIENT_QUOTA_EXCEEDED') {
    return { key: 'accountProfile.documentsQuotaExceeded' }
  }
  if (error.status === 413 || error.code === 'DOCUMENT_TOO_LARGE') return { key: 'accountProfile.documentsTooLarge' }
  if (error.status === 415 || error.code === 'DOCUMENT_UNSUPPORTED_TYPE' || error.code === 'DOCUMENT_TYPE_MISMATCH') {
    return { key: 'accountProfile.documentsInvalidType' }
  }
  return error.message ? { rawMessage: error.message } : { key: 'accountProfile.documentsLoadError' }
}

export function PatientDocumentsSection() {
  const { locale, t } = useLanguage()
  const fileInputRef = useRef(null)
  const [requestVersion, setRequestVersion] = useState(0)
  const [listState, setListState] = useState({ key: null, documents: [], error: null })
  const [selectedFile, setSelectedFile] = useState(null)
  const [dragActive, setDragActive] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [downloadingId, setDownloadingId] = useState(null)
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [feedback, setFeedback] = useState(null)

  const requestKey = String(requestVersion)
  const reload = useCallback(() => setRequestVersion(value => value + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    const currentKey = requestKey
    listMyDocuments(controller.signal)
      .then(({ documents }) => setListState({ key: currentKey, documents, error: null }))
      .catch(error => {
        if (error.name !== 'AbortError') setListState({ key: currentKey, documents: [], error })
      })
    return () => controller.abort()
  }, [requestKey])

  const loading = listState.key !== requestKey
  const documents = listState.documents
  const totalBytes = documents.reduce((sum, doc) => sum + Number(doc.byteSize || 0), 0)
  const storagePercent = Math.min(100, Math.round((totalBytes / maxPatientBytes) * 100))

  function acceptSelectedFile(file) {
    setFeedback(null)
    setSelectedFile(file)
  }

  function handleFileChange(event) {
    acceptSelectedFile(event.target.files?.[0] ?? null)
  }

  function handleClearSelection() {
    setSelectedFile(null)
    setFeedback(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function handleDrop(event) {
    event.preventDefault()
    setDragActive(false)
    if (uploading) return
    const file = event.dataTransfer?.files?.[0] ?? null
    if (file) acceptSelectedFile(file)
  }

  async function handleUpload(event) {
    event.preventDefault()
    if (uploading || !selectedFile) return

    if (selectedFile.size === 0) {
      setFeedback({ type: 'error', key: 'accountProfile.documentsEmptyFile' })
      return
    }
    if (!isSupportedFile(selectedFile)) {
      setFeedback({ type: 'error', key: 'accountProfile.documentsInvalidType' })
      return
    }
    if (selectedFile.size > maxFileBytes) {
      setFeedback({ type: 'error', key: 'accountProfile.documentsTooLarge' })
      return
    }

    setUploading(true)
    setFeedback(null)
    try {
      const { document } = await uploadMyDocument(selectedFile)
      setListState(current => ({
        ...current,
        documents: [document, ...current.documents],
      }))
      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setFeedback({ type: 'success', key: 'accountProfile.documentsUploadSuccess' })
    } catch (error) {
      setFeedback({ type: 'error', ...mapUploadError(error) })
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(doc) {
    if (downloadingId !== null) return
    setDownloadingId(doc.id)
    setFeedback(null)
    try {
      await downloadMyDocument(doc.id, doc.filename)
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        setFeedback({ type: 'error', key: 'accountProfile.documentsSessionExpired' })
      } else {
        setFeedback({ type: 'error', ...(error.message ? { rawMessage: error.message } : { key: 'accountProfile.documentsDownloadError' }) })
      }
    } finally {
      setDownloadingId(null)
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDeleteDoc || deletingId !== null) return
    const target = confirmDeleteDoc
    setDeletingId(target.id)
    setFeedback(null)
    try {
      await deleteMyDocument(target.id)
      setListState(current => ({
        ...current,
        documents: current.documents.filter(item => item.id !== target.id),
      }))
      setConfirmDeleteDoc(null)
      setFeedback({ type: 'success', key: 'accountProfile.documentsDeleteSuccess' })
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        setFeedback({ type: 'error', key: 'accountProfile.documentsSessionExpired' })
      } else {
        setFeedback({ type: 'error', ...(error.message ? { rawMessage: error.message } : { key: 'accountProfile.documentsDeleteError' }) })
      }
    } finally {
      setDeletingId(null)
    }
  }

  const feedbackMessage = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''

  return (
    <section aria-labelledby="patient-documents-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-documents">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-[#0F2747]" id="patient-documents-heading">
            {t('accountProfile.documentsSection')}
          </h2>
          <p className="mt-1 text-sm text-[#43545F]">{t('accountProfile.documentsCopy')}</p>
        </div>
        <span className="rounded-full bg-[#E4EFE9] px-3 py-1 text-xs font-semibold text-[#174E43]">
          {t('accountProfile.documentsBadge')}
        </span>
      </div>

      <p className="mt-4 rounded-xl border border-[#E5DEC9] bg-[#F8F6F1] px-4 py-3 text-xs leading-relaxed text-[#43545F]">
        {t('accountProfile.documentsDemoNotice')}
      </p>

      <div className="mt-5 rounded-xl border border-[#EAE5DA] bg-[#FCFBF8] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#0F2747]">
          <span>{t('accountProfile.documentsStorageLabel')}</span>
          <span>
            {t('accountProfile.documentsQuota', {
              count: new Intl.NumberFormat(locale).format(documents.length),
              used: formatStorageSize(totalBytes, locale),
            })}
          </span>
        </div>
        <div
          aria-label={t('accountProfile.documentsStorageLabel')}
          aria-valuemax={maxPatientBytes}
          aria-valuemin={0}
          aria-valuenow={totalBytes}
          className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E5DEC9]"
          role="progressbar"
        >
          <div
            className="h-full rounded-full bg-[#2C7A68] transition-[width] duration-200"
            style={{ width: `${totalBytes > 0 ? Math.max(storagePercent, 2) : 0}%` }}
          />
        </div>
      </div>

      <form className="mt-5" onSubmit={handleUpload}>
        <div
          className={`rounded-2xl border-2 border-dashed p-5 transition-colors ${dragActive ? 'border-[#2C7A68] bg-[#E4EFE9]/40' : 'border-[#CFC7B9] bg-[#F8F6F1]'}`}
          onDragLeave={event => {
            event.preventDefault()
            setDragActive(false)
          }}
          onDragOver={event => {
            event.preventDefault()
            if (!uploading) setDragActive(true)
          }}
          onDrop={handleDrop}
        >
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#0F2747]">{t('accountProfile.documentsDropTitle')}</p>
              <p className="mt-1 text-xs text-[#43545F]">{t('accountProfile.documentsDropHint')}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                aria-label={t('accountProfile.documentsUploadLabel')}
                className="sr-only"
                disabled={uploading}
                id="patient-document-file"
                onChange={handleFileChange}
                ref={fileInputRef}
                type="file"
              />
              <button
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#0F2747]/30 bg-white px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                type="button"
              >
                {t('accountProfile.documentsChooseFile')}
              </button>
              <button
                className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#2C7A68] px-4 text-sm font-semibold text-white hover:bg-[#226152] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2747] disabled:cursor-not-allowed disabled:opacity-60"
                disabled={uploading || !selectedFile}
                type="submit"
              >
                {uploading ? t('accountProfile.documentsUploading') : t('accountProfile.documentsUploadButton')}
              </button>
            </div>
          </div>

          {selectedFile && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D9D1C5] bg-white px-3.5 py-2.5 text-xs">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere] font-medium text-[#0F2747]">
                {t('accountProfile.documentsSelectedFile', {
                  name: selectedFile.name,
                  size: formatStorageSize(selectedFile.size, locale),
                })}
              </span>
              <button
                className="shrink-0 font-semibold text-[#43545F] hover:text-[#0F2747] hover:underline disabled:opacity-60"
                disabled={uploading}
                onClick={handleClearSelection}
                type="button"
              >
                {t('accountProfile.documentsClearFile')}
              </button>
            </div>
          )}
        </div>
      </form>

      {feedbackMessage && (
        <p
          className={`mt-4 rounded-xl px-4 py-3 text-sm font-medium ${feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedbackMessage}
        </p>
      )}

      {confirmDeleteDoc && (
        <div aria-labelledby="delete-doc-heading" className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4" role="dialog">
          <h3 className="[overflow-wrap:anywhere] text-sm font-semibold text-red-900" id="delete-doc-heading">
            {t('accountProfile.documentsDeleteConfirmTitle', { name: confirmDeleteDoc.filename })}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-red-800">{t('accountProfile.documentsDeleteConfirmCopy')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              className="inline-flex min-h-10 items-center rounded-lg bg-red-700 px-4 text-xs font-semibold text-white hover:bg-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-900 disabled:opacity-60"
              disabled={deletingId !== null}
              onClick={handleConfirmDelete}
              type="button"
            >
              {deletingId !== null ? t('accountProfile.documentsDeleting') : t('accountProfile.documentsDeleteConfirmButton')}
            </button>
            <button
              className="inline-flex min-h-10 items-center rounded-lg border border-[#CFC7B9] bg-white px-4 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
              disabled={deletingId !== null}
              onClick={() => setConfirmDeleteDoc(null)}
              type="button"
            >
              {t('accountProfile.documentsDeleteCancel')}
            </button>
          </div>
        </div>
      )}

      <div className="mt-6">
        {loading && (
          <div aria-label={t('accountProfile.documentsLoading')} className="space-y-3 animate-pulse">
            <div className="h-16 rounded-xl bg-[#EAE5DA]" />
            <div className="h-16 rounded-xl bg-[#EAE5DA]" />
          </div>
        )}

        {!loading && listState.error && (
          <div className="rounded-xl border border-[#D9D1C5] p-4">
            <p className="text-sm text-red-700">{t('accountProfile.documentsLoadError')}</p>
            <button
              className="mt-2 inline-flex min-h-10 items-center rounded-lg bg-[#0F2747] px-4 text-xs font-semibold text-white hover:bg-[#173960]"
              onClick={reload}
              type="button"
            >
              {t('common.tryAgain')}
            </button>
          </div>
        )}

        {!loading && !listState.error && documents.length === 0 && (
          <div className="rounded-xl border border-dashed border-[#D9D1C5] bg-[#FCFBF8] p-6 text-center">
            <p className="text-sm font-medium text-[#43545F]">{t('accountProfile.documentsEmpty')}</p>
          </div>
        )}

        {!loading && !listState.error && documents.length > 0 && (
          <ul className="divide-y divide-[#EAE5DA] rounded-xl border border-[#D9D1C5]">
            {documents.map(doc => (
              <li className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between" key={doc.id}>
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <DocumentTypeIcon mimeType={doc.mimeType} />
                  <div className="min-w-0 flex-1">
                    <p className="[overflow-wrap:anywhere] text-sm font-semibold text-[#0F2747]">{doc.filename}</p>
                    <p className="mt-0.5 text-xs text-[#5B6B76]">
                      {typeLabel(doc.mimeType)} · {formatStorageSize(doc.byteSize, locale)} · {formatDate(doc.createdAt, locale)}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  <button
                    className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-3.5 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                    disabled={downloadingId !== null}
                    onClick={() => handleDownload(doc)}
                    type="button"
                  >
                    {downloadingId === doc.id ? t('accountProfile.documentsDownloading') : t('accountProfile.documentsDownload')}
                  </button>
                  <button
                    className="inline-flex min-h-10 items-center rounded-lg border border-red-200 px-3.5 text-xs font-semibold text-red-700 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700 disabled:opacity-60"
                    disabled={deletingId !== null}
                    onClick={() => setConfirmDeleteDoc(doc)}
                    type="button"
                  >
                    {t('accountProfile.documentsDelete')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
