import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AdminMarketplaceNavigation } from '../components/AdminMarketplaceNavigation.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { specializationDisplayName } from '../i18n/messages.js'
import {
  downloadAdminVerificationDocument,
  getDoctorVerification,
  listAdminVerificationDocuments,
  listDoctorVerifications,
  reviewDoctorVerification,
} from '../lib/api.js'
import { verificationDate, verificationStatusLabel } from '../lib/verification.js'

const VERIFICATION_STATUSES = ['pending', 'approved', 'rejected', 'missing_credentials']

function ReviewDetails({ id, locale, language, onBack, onReviewed, t }) {
  const [verification, setVerification] = useState(null)
  const [documents, setDocuments] = useState([])
  const [docDownloadError, setDocDownloadError] = useState('')
  const [error, setError] = useState('')
  const [reason, setReason] = useState('')
  const [action, setAction] = useState(null)
  const [pending, setPending] = useState(false)
  const [reload, setReload] = useState(0)
  const busy = useRef(false)
  const confirmation = useRef(null)
  const reviewHeading = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      getDoctorVerification(id, controller.signal),
      listAdminVerificationDocuments(id, controller.signal).catch(() => ({ documents: [] })),
    ]).then(([result, docsResult]) => {
      if (controller.signal.aborted) return
      setVerification(result.verification)
      setDocuments(docsResult?.documents ?? [])
    }).catch(cause => {
      if (cause.name !== 'AbortError') setError(t('adminVerification.detailsLoadError'))
    })
    return () => controller.abort()
  }, [id, reload, t])

  useEffect(() => { if (action) confirmation.current?.focus() }, [action])
  useEffect(() => { if (verification) reviewHeading.current?.focus() }, [verification])

  async function confirm(event) {
    event.preventDefault()
    if (busy.current) return
    if (action === 'reject' && !reason.trim()) {
      setError('Enter a rejection reason before confirming.')
      document.getElementById('rejection-reason')?.focus()
      return
    }
    busy.current = true
    setPending(true)
    setError('')
    try {
      await reviewDoctorVerification(verification.id, action, {
        version: verification.version,
        ...(action === 'reject' ? { reason: reason.trim() } : {}),
      })
      onReviewed(`Request ${action === 'approve' ? 'approved' : 'rejected'} for ${verification.fullName}.`)
    } catch (cause) {
      if (cause.code === 'CREDENTIAL_DOCUMENTS_REQUIRED') {
        setError('Required credential certificates must be uploaded before this Doctor can be approved.')
      } else {
        setError(
          cause.status === 409
            ? 'This request changed or is no longer eligible. Reload its latest details before reviewing.'
            : 'The review could not be saved. Please try again.',
        )
      }
      setAction(null)
      if (cause.status === 409) setVerification(null)
    } finally {
      busy.current = false
      setPending(false)
    }
  }

  const eligible = verification?.status === 'pending' && verification.isEnabled
    && verification.registrationNumber?.trim().length >= 2 && verification.issuingAuthority?.trim().length >= 2
    && verification.submittedAt
  const missingDocTypes = verification?.missingDocumentTypes ?? []
  const canApprove = eligible && missingDocTypes.length === 0

  function reloadDetails() {
    setVerification(null)
    setError('')
    setAction(null)
    setReason('')
    setReload(value => value + 1)
  }

  return (
    <section className="verification-panel verification-review" aria-labelledby="review-heading" aria-busy={pending}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#d6d6c9] pb-3">
        <button disabled={pending} onClick={onBack} type="button">
          {t('adminVerification.backToApplications')}
        </button>
      </div>
      <h2 id="review-heading" ref={reviewHeading} tabIndex="-1">{t('adminVerification.reviewHeading')}</h2>
      {error && (
        <div className="verification-notice" role="alert">
          <p>{error}</p>
          <button disabled={pending} onClick={reloadDetails} type="button">{t('adminVerification.reloadDetails')}</button>
        </div>
      )}
      {!verification && !error && <p role="status">{t('adminVerification.loadingDetails')}</p>}
      {verification && (
        <>
          <span className="verification-badge" data-status={verification.status}>
            {verificationStatusLabel(verification.status, t)}
          </span>
          <h3>{verification.fullName}</h3>
          <dl className="verification-details">
            {[
              ['Specializations', verification.specializations.map(item => specializationDisplayName(language, item.name)).join(', ')],
              ['Qualification', verification.qualification],
              ['Experience', `${verification.experienceYears} years`],
              [t('adminVerification.regNumber'), verification.registrationNumber],
              [t('adminVerification.authority'), verification.issuingAuthority],
              [t('adminVerification.submitted'), verificationDate(verification.submittedAt, locale, t)],
              ['Bio', verification.bio],
              ['Clinic', [verification.clinicName, verification.clinicCity, verification.clinicDistrict].filter(Boolean).join(', ')],
              ['Reviewed', verification.reviewedAt ? verificationDate(verification.reviewedAt, locale, t) : 'Not reviewed'],
              ['Reviewer ID', verification.reviewedByUserId],
              ['Rejection reason', verification.rejectionReason],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="verification-text">{value || 'Not provided'}</dd>
              </div>
            ))}
          </dl>
          <p className="verification-disclosure">
            {documents.length > 0
              ? 'Check the submitted credentials and supporting certificates through your trusted manual review process before approving.'
              : 'Check the submitted credentials through your trusted manual review process before approving. This page contains self-reported text and no uploaded certificates yet.'}
          </p>
          <div className="mt-4 rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4">
            <h4 className="text-sm font-semibold text-[#0F2747]">{t('adminVerification.docsHeading')}</h4>
            {docDownloadError && <p className="mt-2 text-xs text-red-700" role="alert">{docDownloadError}</p>}
            {documents.length === 0 ? (
              <p className="mt-1 text-xs text-[#5B6B76]">{t('adminVerification.noDocs')}</p>
            ) : (
              <ul className="mt-2 divide-y divide-[#EAE5DA] rounded-lg border border-[#D9D1C5] bg-white">
                {documents.map(doc => (
                  <li className="flex flex-wrap items-center justify-between gap-2 p-2.5" key={doc.id}>
                    <div className="min-w-0 flex-1">
                      <p className="[overflow-wrap:anywhere] text-xs font-semibold text-[#0F2747]">{doc.filename}</p>
                      <p className="text-[11px] text-[#5B6B76]">
                        {t(`doctorVerification.docTypes.${doc.documentType}`) || doc.documentType}
                      </p>
                    </div>
                    <button
                      className="rounded-lg border border-[#0F2747]/30 px-2.5 py-1 text-xs font-semibold text-[#0F2747]"
                      disabled={pending}
                      onClick={() => {
                        setDocDownloadError('')
                        downloadAdminVerificationDocument(verification.id, doc.id, doc.filename).catch(err => {
                          setDocDownloadError(err.message || 'Could not download document.')
                        })
                      }}
                      type="button"
                    >
                      {t('doctorVerification.download')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {!eligible && (
            <p>
              {verification.status === 'missing_credentials'
                ? 'This Doctor must submit the missing credentials before review.'
                : verification.status === 'pending'
                  ? 'This request cannot be reviewed while credentials are incomplete or the account is disabled.'
                  : 'This review is complete. Further review requires a new submission.'}
            </p>
          )}
          {eligible && missingDocTypes.length > 0 && (
            <p className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900" role="status">
              Missing required certificates ({missingDocTypes.map(type => t(`doctorVerification.docTypes.${type}`) || type).join(', ')}). Approval is blocked until the doctor uploads them; you may still reject with guidance.
            </p>
          )}
          {eligible && !action && (
            <div className="verification-actions">
              {canApprove && (
                <button className="verification-primary" onClick={() => { setError(''); setAction('approve') }} type="button">
                  {t('adminVerification.approve')}
                </button>
              )}
              <button className="verification-danger" onClick={() => { setError(''); setAction('reject') }} type="button">
                {t('adminVerification.reject')}
              </button>
            </div>
          )}
          {action && (
            <form className="verification-confirmation" onSubmit={confirm}>
              <h3 ref={confirmation} tabIndex="-1">
                {action === 'approve' ? t('adminVerification.confirmApproveTitle') : t('adminVerification.confirmRejectTitle')}
              </h3>
              <p>
                {action === 'approve' ? t('adminVerification.confirmApproveCopy') : t('adminVerification.confirmRejectCopy')}
              </p>
              {action === 'reject' && (
                <>
                  <label htmlFor="rejection-reason">{t('adminVerification.rejectionReasonLabel')}</label>
                  <textarea
                    disabled={pending}
                    id="rejection-reason"
                    maxLength={2000}
                    onChange={event => setReason(event.target.value)}
                    required
                    value={reason}
                  />
                </>
              )}
              <div className="verification-actions">
                <button
                  className={action === 'approve' ? 'verification-primary' : 'verification-danger'}
                  disabled={pending || (action === 'reject' && !reason.trim())}
                  type="submit"
                >
                  {pending
                    ? t('adminVerification.saving')
                    : action === 'approve'
                      ? t('adminVerification.confirmApproveButton')
                      : t('adminVerification.confirmRejectButton')}
                </button>
                <button disabled={pending} onClick={() => { setAction(null); setError('') }} type="button">
                  {t('adminVerification.cancel')}
                </button>
              </div>
            </form>
          )}
        </>
      )}
    </section>
  )
}

export function AdminDoctorVerificationsPage() {
  const { language, locale, t } = useLanguage()
  const [status, setStatus] = useState('pending')
  const [offset, setOffset] = useState(0)
  const [data, setData] = useState(null)
  const [counts, setCounts] = useState(null)
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    listDoctorVerifications({ status, offset, signal: controller.signal }).then(result => {
      if (!controller.signal.aborted) {
        setData(result)
        if (result?.counts) setCounts(result.counts)
      }
    }).catch(cause => {
      if (cause.name !== 'AbortError') setError(t('adminVerification.loadError'))
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [status, offset, reload, t])

  function beginQueueLoad() {
    setLoading(true)
    setError('')
    setData(null)
  }

  const showPagination = data && (offset > 0 || data.hasMore)

  return (
    <div className="verification-workspace">
      <PublicHeader />
      <main className="verification-shell verification-shell-wide">
        <p className="verification-eyebrow">{t('adminVerification.eyebrow')}</p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1>{t('adminVerification.title')}</h1>
          <Link className="text-sm font-semibold text-[#2C7A68] hover:underline" to="/admin/refunds">
            {t('adminVerification.refundQueueLink')}
          </Link>
        </div>
        <AdminMarketplaceNavigation />
        <p className="verification-intro">{t('adminVerification.intro')}</p>

        <div className="verification-filters" role="group" aria-label={t('adminVerification.statusFilterLabel')}>
          {VERIFICATION_STATUSES.map(value => {
            const label = verificationStatusLabel(value, t)
            const count = counts && typeof counts[value] === 'number' ? counts[value] : null
            return (
              <button
                aria-pressed={status === value}
                disabled={loading}
                key={value}
                onClick={() => {
                  beginQueueLoad()
                  setStatus(value)
                  setOffset(0)
                  setSelected(null)
                  setSuccess('')
                  setReload(current => current + 1)
                }}
                type="button"
              >
                {count !== null ? `${label} (${count})` : label}
              </button>
            )
          })}
        </div>

        {success && <p className="verification-success" role="status">{success}</p>}
        {loading && !selected && <p role="status">{t('adminVerification.loading')}</p>}
        {error && !selected && (
          <div className="verification-notice" role="alert">
            <p>{error}</p>
            <button onClick={() => { beginQueueLoad(); setReload(value => value + 1) }} type="button">
              {t('common.tryAgain')}
            </button>
          </div>
        )}

        {selected ? (
          <ReviewDetails
            id={selected}
            key={selected}
            language={language}
            locale={locale}
            onBack={() => setSelected(null)}
            onReviewed={message => {
              beginQueueLoad()
              setSuccess(message)
              setSelected(null)
              setReload(value => value + 1)
            }}
            t={t}
          />
        ) : (
          <>
            {data?.items.length === 0 && (
              <p className="verification-panel">{t(`adminVerification.empty.${status}`)}</p>
            )}

            {data && data.items.length > 0 && (
              <>
                <section aria-label={t('adminVerification.requestsLabel')} className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {data.items.map(item => (
                    <article className="verification-panel flex flex-col justify-between gap-4" key={item.id}>
                      <div>
                        <span className="verification-badge" data-status={item.status}>
                          {verificationStatusLabel(item.status, t)}
                        </span>
                        <h2 className="mt-3">{item.fullName}</h2>
                        <p className="text-sm text-[#43545F]">
                          {item.qualification} · {item.specializations.map(value => specializationDisplayName(language, value.name)).join(', ') || t('adminVerification.noSpecializations')}
                        </p>
                        <dl className="verification-details sm:grid-cols-2">
                          <div>
                            <dt>{t('adminVerification.regNumber')}</dt>
                            <dd>{item.registrationNumber || t('adminVerification.missingValue')}</dd>
                          </div>
                          <div>
                            <dt>{t('adminVerification.authority')}</dt>
                            <dd>{item.issuingAuthority || t('adminVerification.missingValue')}</dd>
                          </div>
                          <div>
                            <dt>{t('adminVerification.submitted')}</dt>
                            <dd>{verificationDate(item.submittedAt, locale, t)}</dd>
                          </div>
                        </dl>
                        {!item.isEnabled && (
                          <p className="verification-notice">{t('adminVerification.disabledNotice')}</p>
                        )}
                      </div>
                      <div>
                        <button
                          aria-pressed={selected === item.id}
                          className={item.status === 'pending' ? 'verification-primary w-full' : 'w-full'}
                          onClick={() => setSelected(item.id)}
                          type="button"
                        >
                          {item.status === 'pending'
                            ? t('adminVerification.reviewApplication')
                            : t('adminVerification.viewDetails')}
                        </button>
                      </div>
                    </article>
                  ))}
                </section>

                {showPagination && (
                  <nav className="verification-actions" aria-label={t('adminVerification.pagesLabel')}>
                    <button
                      disabled={offset === 0}
                      onClick={() => {
                        beginQueueLoad()
                        setOffset(value => value - 20)
                        setSelected(null)
                      }}
                      type="button"
                    >
                      {t('common.previous')}
                    </button>
                    <button
                      disabled={!data.hasMore}
                      onClick={() => {
                        beginQueueLoad()
                        setOffset(value => value + 20)
                        setSelected(null)
                      }}
                      type="button"
                    >
                      {t('common.next')}
                    </button>
                  </nav>
                )}
              </>
            )}
          </>
        )}
      </main>
    </div>
  )
}
