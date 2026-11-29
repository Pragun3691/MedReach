import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { FormField, inputClassName } from '../components/FormField.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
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

const mandatoryOrder = [
  'registration_certificate',
  'degree_certificate',
  'specialization_certificate',
]

function formatCredentialSize(bytes) {
  if (!bytes) return '0 KiB'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`
  return `${(bytes / 1024).toFixed(1)} KiB`
}

function CredentialSlotCard({
  docType,
  title,
  required,
  docsLocked,
  existingDocs,
  busyType,
  feedback,
  onUpload,
  onDownload,
  onDelete,
  t,
}) {
  const inputRef = useRef(null)
  const isBusy = busyType === docType
  const anyBusy = Boolean(busyType)
  const latestDoc = existingDocs[0] ?? null
  const isRequiredSingle = required

  async function handleFileSelect(event) {
    const file = event.target.files?.[0]
    if (!file || anyBusy || docsLocked) return
    await onUpload(docType, file, isRequiredSingle ? latestDoc : null)
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <div
      className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4"
      data-testid={`credential-slot-${docType}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="!m-0 text-sm font-semibold text-[#0F2747]">{title}</h3>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
              required
                ? latestDoc
                  ? 'bg-[#E4EFE9] text-[#174E43]'
                  : 'border border-amber-200 bg-amber-50 text-amber-900'
                : 'bg-[#EDE8DA] text-[#43545F]'
            }`}
          >
            {required ? t('doctorVerification.requiredBadge') : t('doctorVerification.optionalBadge')}
          </span>
        </div>

        {!docsLocked && (
          <div className="flex items-center gap-2">
            <input
              accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              aria-label={title}
              className="sr-only"
              disabled={anyBusy}
              id={`credential-file-${docType}`}
              onChange={handleFileSelect}
              ref={inputRef}
              type="file"
            />
            <button
              className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[#0F2747]/30 bg-white px-3 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6] disabled:opacity-60"
              disabled={anyBusy}
              onClick={() => inputRef.current?.click()}
              type="button"
            >
              {isBusy
                ? t('doctorVerification.uploading')
                : latestDoc && isRequiredSingle
                  ? t('doctorVerification.replaceFile')
                  : t('doctorVerification.chooseFile')}
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <p
          className={`mt-2 rounded-lg px-3 py-2 text-xs font-medium ${
            feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'
          }`}
          role={feedback.type === 'error' ? 'alert' : 'status'}
        >
          {feedback.message}
        </p>
      )}

      {existingDocs.length > 0 && (
        <ul className="mt-3 divide-y divide-[#EAE5DA] rounded-lg border border-[#D9D1C5] bg-white">
          {existingDocs.map(doc => (
            <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5" key={doc.id}>
              <div className="min-w-0 flex-1">
                <p className="[overflow-wrap:anywhere] text-xs font-semibold text-[#0F2747]">{doc.filename}</p>
                <p className="text-[11px] text-[#5B6B76]">{formatCredentialSize(doc.byteSize)}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  className="!min-h-8 rounded-lg border border-[#0F2747]/30 px-2.5 py-1 text-xs font-semibold text-[#0F2747]"
                  disabled={anyBusy}
                  onClick={() => onDownload(docType, doc)}
                  type="button"
                >
                  {t('doctorVerification.download')}
                </button>
                {!docsLocked && (
                  <button
                    className="!min-h-8 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-700"
                    disabled={anyBusy}
                    onClick={() => onDelete(docType, doc)}
                    type="button"
                  >
                    {t('doctorVerification.delete')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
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
  const [busyDocType, setBusyDocType] = useState('')
  const [slotFeedback, setSlotFeedback] = useState({})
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

  const editable = verification && ['missing_credentials', 'rejected'].includes(verification.status)
  const docsLocked = verification?.status === 'approved'
  const requiredDocTypes = verification?.requiredDocumentTypes?.length
    ? mandatoryOrder.filter(type => verification.requiredDocumentTypes.includes(type))
    : []
  const displayMandatoryTypes = requiredDocTypes.length > 0
    ? requiredDocTypes
    : ['registration_certificate', 'degree_certificate']
  const presentDocTypes = new Set(documents.map(doc => doc.documentType))
  const missingDocTypes = requiredDocTypes.filter(type => !presentDocTypes.has(type))
  const credentialFieldErrors = validateCredentials(values, t)
  const readyToSubmit = editable && Object.keys(credentialFieldErrors).length === 0 && missingDocTypes.length === 0

  async function refreshVerificationStatus() {
    try {
      const refreshed = await getMyVerification()
      if (refreshed?.verification) {
        setVerification(refreshed.verification)
      }
    } catch {
      // Keep current view state if background refresh fails.
    }
  }

  async function handleSlotUpload(docType, file, previousDocToReplace) {
    setBusyDocType(docType)
    setSlotFeedback(current => ({ ...current, [docType]: null }))
    try {
      const result = await uploadMyCredentialDocument(file, docType)
      if (previousDocToReplace) {
        await deleteMyCredentialDocument(previousDocToReplace.id).catch(() => {})
        setDocuments(current => [result.document, ...current.filter(item => item.id !== previousDocToReplace.id)])
      } else {
        setDocuments(current => [result.document, ...current])
      }
      setSlotFeedback(current => ({
        ...current,
        [docType]: { type: 'success', message: t('doctorVerification.docUploaded') },
      }))
      await refreshVerificationStatus()
    } catch (uploadError) {
      setSlotFeedback(current => ({
        ...current,
        [docType]: {
          type: 'error',
          message: uploadError.message || t('doctorVerification.docUploadError'),
        },
      }))
    } finally {
      setBusyDocType('')
    }
  }

  async function handleSlotDownload(docType, doc) {
    setBusyDocType(docType)
    setSlotFeedback(current => ({ ...current, [docType]: null }))
    try {
      await downloadMyCredentialDocument(doc.id, doc.filename)
    } catch (downloadError) {
      setSlotFeedback(current => ({
        ...current,
        [docType]: {
          type: 'error',
          message: downloadError.message || t('doctorVerification.docDownloadError'),
        },
      }))
    } finally {
      setBusyDocType('')
    }
  }

  async function handleSlotDelete(docType, doc) {
    if (docsLocked) return
    setBusyDocType(docType)
    setSlotFeedback(current => ({ ...current, [docType]: null }))
    try {
      await deleteMyCredentialDocument(doc.id)
      setDocuments(current => current.filter(item => item.id !== doc.id))
      setSlotFeedback(current => ({
        ...current,
        [docType]: { type: 'success', message: t('doctorVerification.docDeleted') },
      }))
      await refreshVerificationStatus()
    } catch (deleteError) {
      setSlotFeedback(current => ({
        ...current,
        [docType]: {
          type: 'error',
          message: deleteError.message || t('doctorVerification.docDeleteError'),
        },
      }))
    } finally {
      setBusyDocType('')
    }
  }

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
        registrationNumber: values.registrationNumber.trim(),
        issuingAuthority: values.issuingAuthority.trim(),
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

  function reloadStatus() {
    setLoading(true)
    setErrorState(null)
    setSuccessKey('')
    setReload(value => value + 1)
  }

  const errorMessage = errorState ? (errorState.key ? t(errorState.key) : errorState.rawMessage) : ''
  const successMessage = successKey ? t(successKey) : ''

  return (
    <div className="verification-workspace">
      <PublicHeader editorial />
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
                <div className="space-y-4">
                  <h3 className="text-base font-semibold text-[#0F2747]">{t('doctorVerification.step1Heading')}</h3>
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
                </div>

                <div className="space-y-3 border-t border-[#D9D1C5] pt-4">
                  <h3 className="text-base font-semibold text-[#0F2747]">{t('doctorVerification.step2Heading')}</h3>
                  <p className="text-xs text-[#43545F]">{t('doctorVerification.docsGuidance')}</p>
                  {displayMandatoryTypes.map(type => (
                    <CredentialSlotCard
                      busyType={busyDocType}
                      docType={type}
                      docsLocked={docsLocked}
                      existingDocs={documents.filter(doc => doc.documentType === type)}
                      feedback={slotFeedback[type]}
                      key={type}
                      onDelete={handleSlotDelete}
                      onDownload={handleSlotDownload}
                      onUpload={handleSlotUpload}
                      required
                      t={t}
                      title={t(`doctorVerification.docTypes.${type}`)}
                    />
                  ))}
                </div>

                <div className="space-y-3 border-t border-[#D9D1C5] pt-4">
                  <h3 className="text-base font-semibold text-[#0F2747]">{t('doctorVerification.step3Heading')}</h3>
                  <CredentialSlotCard
                    busyType={busyDocType}
                    docType="additional_qualification"
                    docsLocked={docsLocked}
                    existingDocs={documents.filter(doc => doc.documentType === 'additional_qualification')}
                    feedback={slotFeedback.additional_qualification}
                    onDelete={handleSlotDelete}
                    onDownload={handleSlotDownload}
                    onUpload={handleSlotUpload}
                    required={false}
                    t={t}
                    title={t('doctorVerification.docTypes.additional_qualification')}
                  />
                </div>

                <div className="space-y-3 border-t border-[#D9D1C5] pt-4">
                  <h3 className="text-base font-semibold text-[#0F2747]">{t('doctorVerification.step4Heading')}</h3>
                  {!readyToSubmit && (
                    <p className="text-xs text-[#5B6B76]">{t('doctorVerification.submitBlockedHint')}</p>
                  )}
                  <button
                    className="verification-primary"
                    disabled={pending || !readyToSubmit}
                    type="submit"
                  >
                    {pending
                      ? t('doctorVerification.submitting')
                      : verification.status === 'rejected'
                        ? t('doctorVerification.resubmitButton')
                        : t('doctorVerification.submitButton')}
                  </button>
                </div>
              </form>
            ) : (
              <>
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
                {docsLocked && (
                  <p className="mt-2 rounded-lg border border-[#2C7A68]/30 bg-[#E4EFE9] px-3 py-2 text-xs text-[#174E43]">
                    {t('doctorVerification.docsLockedNotice')}
                  </p>
                )}
                <div className="mt-4 space-y-3">
                  {[...displayMandatoryTypes, 'additional_qualification'].map(type => {
                    const docsForType = documents.filter(doc => doc.documentType === type)
                    if (docsForType.length === 0 && type === 'additional_qualification') return null
                    return (
                      <CredentialSlotCard
                        busyType={busyDocType}
                        docType={type}
                        docsLocked={docsLocked}
                        existingDocs={docsForType}
                        feedback={slotFeedback[type]}
                        key={type}
                        onDelete={handleSlotDelete}
                        onDownload={handleSlotDownload}
                        onUpload={handleSlotUpload}
                        required={displayMandatoryTypes.includes(type)}
                        t={t}
                        title={t(`doctorVerification.docTypes.${type}`)}
                      />
                    )
                  })}
                </div>
              </>
            )}

            {verification.status === 'approved' && (
              <div className="mt-4">
                <Link className="verification-primary" to="/doctor/availability">{t('doctorVerification.manageAvailability')}</Link>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  )
}
