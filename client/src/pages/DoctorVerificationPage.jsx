import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { FormField, inputClassName } from '../components/FormField.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import {
  deleteMyCredentialDocument,
  downloadMyCredentialDocument,
  getMyVerification,
  listMyCredentialDocuments,
  submitMyVerification,
  uploadMyCredentialDocument,
} from '../lib/api.js'
import { validateCredentials, verificationDate, verificationStatusLabel } from '../lib/verification.js'

const credentialTypeKeys = [
  'registration_certificate',
  'degree_certificate',
  'specialization_certificate',
  'additional_qualification',
]

function formatCredentialSize(bytes) {
  if (!bytes) return '0 KiB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
  return `${(bytes / 1024).toFixed(1)} KiB`
}

export function DoctorVerificationPage() {
  const { locale, t } = useLanguage()
  const [verification, setVerification] = useState(null)
  const [values, setValues] = useState({ registrationNumber: '', issuingAuthority: '' })
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(true)
  const [errorState, setErrorState] = useState(null)
  const [successKey, setSuccessKey] = useState('')
  const [pending, setPending] = useState(false)
  const [documents, setDocuments] = useState([])
  const [docType, setDocType] = useState('registration_certificate')
  const [docFile, setDocFile] = useState(null)
  const [docBusy, setDocBusy] = useState(false)
  const [docFeedback, setDocFeedback] = useState(null)
  const docInputRef = useRef(null)
  const busy = useRef(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      getMyVerification(controller.signal),
      listMyCredentialDocuments(controller.signal).catch(() => ({ documents: [] })),
    ]).then(([verResult, docsResult]) => {
      if (controller.signal.aborted) return
      const value = verResult.verification
      setVerification(value)
      setValues({ registrationNumber: value.registrationNumber ?? '', issuingAuthority: value.issuingAuthority ?? '' })
      setDocuments(docsResult?.documents ?? [])
    }).catch(reason => {
      if (reason.name !== 'AbortError') setErrorState({ key: 'doctorVerification.loadError' })
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [reload])

  async function submit(event) {
    event.preventDefault()
    if (busy.current) return
    const nextErrors = validateCredentials(values, t)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) {
      document.getElementById(`verification-${Object.keys(nextErrors)[0]}`)?.focus()
      return
    }
    if (missingDocTypes.length > 0) {
      setErrorState({ key: 'doctorVerification.requiredDocsMissingError' })
      return
    }
    busy.current = true
    setPending(true)
    setErrorState(null)
    try {
      const result = await submitMyVerification({
        registrationNumber: values.registrationNumber.trim(), issuingAuthority: values.issuingAuthority.trim(),
        version: verification.version,
      })
      setVerification(result.verification)
      setSuccessKey('doctorVerification.submitSuccess')
    } catch (reason) {
      if (reason.code === 'VERIFICATION_CONFLICT') {
        setErrorState({ key: 'doctorVerification.conflictError' })
      } else if (reason.code === 'CREDENTIAL_DOCUMENTS_REQUIRED') {
        setErrorState({ key: 'doctorVerification.requiredDocsMissingError' })
      } else if (reason.code === 'CREDENTIALS_IN_USE' && reason.message) {
        setErrorState({ rawMessage: reason.message })
      } else {
        setErrorState({ key: 'doctorVerification.submitError' })
      }
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const editable = verification && ['missing_credentials', 'rejected'].includes(verification.status)
  const docsLocked = verification?.status === 'approved'
  const requiredDocTypes = verification?.requiredDocumentTypes ?? []
  const presentDocTypes = new Set(documents.map(doc => doc.documentType))
  const missingDocTypes = requiredDocTypes.filter(type => !presentDocTypes.has(type))

  async function refreshVerificationStatus() {
    try {
      const refreshed = await getMyVerification()
      if (refreshed?.verification) {
        setVerification(refreshed.verification)
      }
    } catch {
      // Keep current view state if background refresh fails; upload/delete feedback already succeeded.
    }
  }

  async function handleCredentialUpload(event) {
    event.preventDefault()
    if (docBusy || !docFile || docsLocked) return
    setDocBusy(true)
    setDocFeedback(null)
    try {
      const result = await uploadMyCredentialDocument(docFile, docType)
      setDocuments(current => [result.document, ...current])
      setDocFile(null)
      if (docInputRef.current) docInputRef.current.value = ''
      setDocFeedback({ type: 'success', key: 'doctorVerification.docUploaded' })
      await refreshVerificationStatus()
    } catch (uploadError) {
      setDocFeedback({
        type: 'error',
        ...(uploadError.message ? { rawMessage: uploadError.message } : { key: 'doctorVerification.docUploadError' }),
      })
    } finally {
      setDocBusy(false)
    }
  }

  async function handleCredentialDownload(doc) {
    if (docBusy) return
    setDocBusy(true)
    setDocFeedback(null)
    try {
      await downloadMyCredentialDocument(doc.id, doc.filename)
    } catch (downloadError) {
      setDocFeedback({
        type: 'error',
        ...(downloadError.message ? { rawMessage: downloadError.message } : { key: 'doctorVerification.docDownloadError' }),
      })
    } finally {
      setDocBusy(false)
    }
  }

  async function handleCredentialDelete(doc) {
    if (docBusy || docsLocked) return
    setDocBusy(true)
    setDocFeedback(null)
    try {
      await deleteMyCredentialDocument(doc.id)
      setDocuments(current => current.filter(item => item.id !== doc.id))
      setDocFeedback({ type: 'success', key: 'doctorVerification.docDeleted' })
      await refreshVerificationStatus()
    } catch (deleteError) {
      setDocFeedback({
        type: 'error',
        ...(deleteError.message ? { rawMessage: deleteError.message } : { key: 'doctorVerification.docDeleteError' }),
      })
    } finally {
      setDocBusy(false)
    }
  }

  function reloadStatus() {
    setLoading(true)
    setErrorState(null)
    setSuccessKey('')
    setReload(value => value + 1)
  }

  const errorMessage = errorState ? (errorState.key ? t(errorState.key) : errorState.rawMessage) : ''
  const successMessage = successKey ? t(successKey) : ''
  const docFeedbackMessage = docFeedback ? (docFeedback.key ? t(docFeedback.key) : docFeedback.rawMessage) : ''

  return (
    <div className="verification-workspace">
      <PublicHeader allowLanguageToggle editorial />
      <main className="verification-shell">
        <p className="verification-eyebrow">{t('doctorVerification.eyebrow')}</p>
        <h1>{t('doctorVerification.title')}</h1>
        <p className="verification-intro">{t('doctorVerification.intro')}</p>
        {loading && <p role="status">{t('doctorVerification.loading')}</p>}
        {errorMessage && (
          <div className="verification-notice" role="alert">
            <p>{errorMessage}</p>
            <button disabled={pending} onClick={reloadStatus} type="button">{t('doctorVerification.reloadStatus')}</button>
          </div>
        )}
        {successMessage && <p className="verification-success" role="status">{successMessage}</p>}
        {!loading && verification && (
          <section className="verification-panel" aria-labelledby="verification-status">
            <span className="verification-badge" data-status={verification.status}>
              {verificationStatusLabel(verification.status, t)}
            </span>
            <h2 id="verification-status">
              {editable
                ? t('doctorVerification.headingRequired')
                : verification.status === 'approved'
                  ? t('doctorVerification.headingApproved')
                  : t('doctorVerification.headingPending')}
            </h2>
            {verification.status === 'missing_credentials' && <p>{t('doctorVerification.missingCopy')}</p>}
            {verification.status === 'rejected' && (
              <div className="verification-notice">
                <strong>{t('doctorVerification.rejectionReasonHeading')}</strong>
                <p className="verification-text">{verification.rejectionReason}</p>
                <p>{t('doctorVerification.rejectedCopy')}</p>
              </div>
            )}
            {verification.status !== 'approved' && <p>{t('doctorVerification.privateNotice')}</p>}
            {verification.submittedAt && (
              <p>{t('doctorVerification.submittedLabel')}: {verificationDate(verification.submittedAt, locale, t)}</p>
            )}
            {editable ? (
              <form className="registration-form verification-form" noValidate onSubmit={submit} aria-busy={pending}>
                {['registrationNumber', 'issuingAuthority'].map(name => (
                  <FormField
                    error={errors[name] ? validateCredentials(values, t)[name] : undefined}
                    id={`verification-${name}`}
                    key={name}
                    label={name === 'registrationNumber' ? t('doctorVerification.regNumberLabel') : t('doctorVerification.authorityLabel')}
                  >
                    <input
                      aria-describedby={errors[name] ? `verification-${name}-error` : undefined}
                      aria-invalid={Boolean(errors[name])}
                      className={inputClassName}
                      disabled={pending}
                      id={`verification-${name}`}
                      maxLength={name === 'registrationNumber' ? 100 : 160}
                      onBlur={() => setErrors(current => ({ ...current, [name]: validateCredentials(values, t)[name] }))}
                      onChange={event => {
                        const next = { ...values, [name]: event.target.value }
                        setValues(next)
                        if (Object.hasOwn(errors, name)) {
                          setErrors(current => ({ ...current, [name]: validateCredentials(next, t)[name] }))
                        }
                      }}
                      required
                      value={values[name]}
                    />
                  </FormField>
                ))}
                <button className="verification-primary" disabled={pending} type="submit">
                  {pending
                    ? t('doctorVerification.submitting')
                    : verification.status === 'rejected'
                      ? t('doctorVerification.resubmitButton')
                      : t('doctorVerification.submitButton')}
                </button>
              </form>
            ) : (
              <dl className="verification-details">
                <div>
                  <dt>{t('doctorVerification.regNumberLabel')}</dt>
                  <dd>{verification.registrationNumber}</dd>
                </div>
                <div>
                  <dt>{t('doctorVerification.authorityLabel')}</dt>
                  <dd>{verification.issuingAuthority}</dd>
                </div>
              </dl>
            )}
            {verification.status === 'approved' && (
              <Link className="verification-primary" to="/doctor/availability">{t('doctorVerification.manageAvailability')}</Link>
            )}
          </section>
        )}
        {!loading && verification && (
          <section aria-labelledby="credential-docs-heading" className="verification-panel mt-6">
            <h2 id="credential-docs-heading">{t('doctorVerification.docsHeading')}</h2>
            <p className="mt-1 text-sm text-[#43545F]">{t('doctorVerification.docsGuidance')}</p>
            {!docsLocked && requiredDocTypes.length > 0 && (
              <div className="mt-3 rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-3.5">
                <p className="text-xs font-semibold text-[#0F2747]">{t('doctorVerification.requiredDocsHeading')}</p>
                {verification.status === 'pending' && missingDocTypes.length > 0 && (
                  <p className="mt-1 text-xs font-medium text-amber-800">{t('doctorVerification.requiredDocsPendingNotice')}</p>
                )}
                <ul className="mt-2 flex flex-wrap gap-2">
                  {requiredDocTypes.map(type => {
                    const present = presentDocTypes.has(type)
                    return (
                      <li
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${present ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}
                        key={type}
                      >
                        <span>{t(`doctorVerification.docTypes.${type}`)}</span>
                        <span>· {present ? t('doctorVerification.docStatusPresent') : t('doctorVerification.docStatusMissing')}</span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            )}
            {docsLocked && (
              <p className="mt-2 rounded-lg border border-[#2C7A68]/30 bg-[#E4EFE9] px-3 py-2 text-xs text-[#174E43]">
                {t('doctorVerification.docsLockedNotice')}
              </p>
            )}
            {docFeedbackMessage && (
              <p
                className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${docFeedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
                role={docFeedback.type === 'error' ? 'alert' : 'status'}
              >
                {docFeedbackMessage}
              </p>
            )}
            {!docsLocked && (
              <form className="mt-4 space-y-4" onSubmit={handleCredentialUpload}>
                <div className="max-w-xs">
                  <label className="block text-xs font-semibold text-[#0F2747]" htmlFor="credential-doc-type">
                    {t('doctorVerification.docTypeLabel')}
                  </label>
                  <select
                    className="mt-1 block min-h-11 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    disabled={docBusy}
                    id="credential-doc-type"
                    onChange={event => setDocType(event.target.value)}
                    value={docType}
                  >
                    {credentialTypeKeys.map(value => (
                      <option key={value} value={value}>{t(`doctorVerification.docTypes.${value}`)}</option>
                    ))}
                  </select>
                </div>

                <div
                  className="rounded-2xl border-2 border-dashed border-[#CFC7B9] bg-[#F8F6F1] p-5 transition-colors hover:border-[#2C7A68]/70"
                  onDragOver={event => event.preventDefault()}
                  onDrop={event => {
                    event.preventDefault()
                    if (docBusy) return
                    const dropped = event.dataTransfer.files?.[0]
                    if (dropped) {
                      setDocFile(dropped)
                      setDocFeedback(null)
                    }
                  }}
                >
                  <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0F2747]">{t('doctorVerification.dropTitle')}</p>
                      <p className="mt-1 text-xs text-[#43545F]">{t('doctorVerification.dropHint')}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        aria-label={t('doctorVerification.fileInputLabel')}
                        className="sr-only"
                        disabled={docBusy}
                        id="credential-doc-file"
                        onChange={event => {
                          setDocFile(event.target.files?.[0] ?? null)
                          setDocFeedback(null)
                        }}
                        ref={docInputRef}
                        type="file"
                      />
                      <button
                        className="inline-flex min-h-10 items-center justify-center rounded-lg border border-[#0F2747]/30 bg-white px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                        disabled={docBusy}
                        onClick={() => docInputRef.current?.click()}
                        type="button"
                      >
                        {t('doctorVerification.chooseFile')}
                      </button>
                      <button
                        className="inline-flex min-h-10 items-center justify-center rounded-lg bg-[#2C7A68] px-4 text-sm font-semibold text-white hover:bg-[#226152] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2747] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={docBusy || !docFile}
                        type="submit"
                      >
                        {docBusy ? t('doctorVerification.uploading') : t('doctorVerification.uploadButton')}
                      </button>
                    </div>
                  </div>
                  {docFile && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D9D1C5] bg-white px-3.5 py-2.5 text-xs">
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] font-medium text-[#0F2747]">
                        {t('doctorVerification.selectedFile', { name: docFile.name, size: formatCredentialSize(docFile.size) })}
                      </span>
                      <button
                        className="font-semibold text-[#0F2747] underline hover:text-[#2C7A68]"
                        disabled={docBusy}
                        onClick={() => {
                          setDocFile(null)
                          if (docInputRef.current) docInputRef.current.value = ''
                        }}
                        type="button"
                      >
                        {t('doctorVerification.removeSelection')}
                      </button>
                    </div>
                  )}
                </div>
              </form>
            )}
            <ul className="mt-4 divide-y divide-[#EAE5DA] rounded-xl border border-[#D9D1C5]">
              {documents.length === 0 ? (
                <li className="p-3 text-xs text-[#5B6B76]">{t('doctorVerification.emptyDocs')}</li>
              ) : documents.map(doc => (
                <li className="flex flex-wrap items-center justify-between gap-2 p-3" key={doc.id}>
                  <div className="min-w-0 flex-1">
                    <p className="[overflow-wrap:anywhere] text-sm font-semibold text-[#0F2747]">{doc.filename}</p>
                    <p className="text-xs text-[#5B6B76]">
                      {credentialTypeKeys.includes(doc.documentType)
                        ? t(`doctorVerification.docTypes.${doc.documentType}`)
                        : doc.documentType} · {formatCredentialSize(doc.byteSize)}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      className="rounded-lg border border-[#0F2747]/30 px-3 py-1.5 text-xs font-semibold text-[#0F2747]"
                      disabled={docBusy}
                      onClick={() => handleCredentialDownload(doc)}
                      type="button"
                    >
                      {t('doctorVerification.download')}
                    </button>
                    {!docsLocked && (
                      <button
                        className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700"
                        disabled={docBusy}
                        onClick={() => handleCredentialDelete(doc)}
                        type="button"
                      >
                        {t('doctorVerification.delete')}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}
