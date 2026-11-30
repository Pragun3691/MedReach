import { useEffect, useState } from 'react'
import { useLanguage } from '../hooks/useLanguage.js'
import {
  confirmMobileOtp,
  getVerificationStatus,
  requestEmailVerification,
  requestMobileOtp,
  updateAccountContact,
} from '../lib/api.js'

export function ContactVerificationCard() {
  const { t } = useLanguage()
  const [statusData, setStatusData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [editingEmail, setEditingEmail] = useState(false)
  const [emailInput, setEmailInput] = useState('')
  const [mobileInput, setMobileInput] = useState('')
  const [otpInput, setOtpInput] = useState('')
  const [otpRequested, setOtpRequested] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [mobileFeedback, setMobileFeedback] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve(getVerificationStatus?.(controller.signal))
      .then(data => {
        if (!controller.signal.aborted && data) {
          setStatusData(data)
          setEmailInput(data.email ?? '')
          setMobileInput(data.mobileNumber ?? '')
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [])

  async function handleSendEmailVerification() {
    if (busy) return
    setBusy(true)
    setFeedback(null)
    try {
      await requestEmailVerification()
      setFeedback({ type: 'success', key: 'contactVerification.emailSent' })
    } catch (error) {
      if (error?.code === 'DELIVERY_PROVIDER_UNAVAILABLE') {
        setFeedback({ type: 'error', key: 'contactVerification.emailUnavailable' })
      } else if (error?.code === 'EMAIL_ALREADY_VERIFIED') {
        setStatusData(current => current ? { ...current, emailVerified: true } : current)
        setFeedback({ type: 'success', key: 'contactVerification.alreadyVerified' })
      } else if (error?.code === 'CHALLENGE_COOLDOWN' || error?.code === 'RATE_LIMIT_EXCEEDED' || error?.status === 429) {
        setFeedback({ type: 'error', rawMessage: error.message || t('auth.rateLimited') })
      } else {
        setFeedback({ type: 'error', rawMessage: error?.message || t('contactVerification.emailError') })
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveEmail(event) {
    event.preventDefault()
    if (busy) return
    const trimmed = emailInput.trim()
    if (!/^\S+@\S+\.\S+$/.test(trimmed)) {
      setFeedback({ type: 'error', key: 'auth.validEmail' })
      return
    }
    setBusy(true)
    setFeedback(null)
    try {
      const updated = await updateAccountContact({ email: trimmed })
      setStatusData(updated)
      setEmailInput(updated.email ?? trimmed)
      setEditingEmail(false)
      setFeedback({ type: 'success', key: 'contactVerification.emailUpdated' })
    } catch (error) {
      setFeedback({ type: 'error', rawMessage: error?.message || t('contactVerification.emailError') })
    } finally {
      setBusy(false)
    }
  }

  async function handleSendOtp(event) {
    event.preventDefault()
    if (busy) return
    const trimmed = mobileInput.trim()
    if (!trimmed) {
      setMobileFeedback({ type: 'error', key: 'googleAuth.mobileInvalid' })
      return
    }
    setBusy(true)
    setMobileFeedback(null)
    try {
      const result = await requestMobileOtp(trimmed)
      setOtpRequested(true)
      setStatusData(current => current ? {
        ...current,
        mobileNumber: result.mobileNumber ?? trimmed,
        mobileVerified: false,
      } : current)
      setMobileFeedback({
        type: 'success',
        rawMessage: t('contactVerification.otpSent', { mobile: result.mobileNumber ?? trimmed }),
      })
    } catch (error) {
      if (error?.code === 'DELIVERY_PROVIDER_UNAVAILABLE') {
        setMobileFeedback({ type: 'error', key: 'contactVerification.smsUnavailable' })
      } else {
        setMobileFeedback({ type: 'error', rawMessage: error?.message || t('contactVerification.otpError') })
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleVerifyOtp(event) {
    event.preventDefault()
    if (busy) return
    const code = otpInput.trim()
    if (!/^[0-9]{6}$/.test(code)) {
      setMobileFeedback({ type: 'error', key: 'contactVerification.otpError' })
      return
    }
    setBusy(true)
    setMobileFeedback(null)
    try {
      const result = await confirmMobileOtp(code)
      setOtpRequested(false)
      setOtpInput('')
      setStatusData(current => current ? {
        ...current,
        mobileNumber: result.mobileNumber ?? current.mobileNumber,
        mobileVerified: true,
      } : current)
      setMobileFeedback({ type: 'success', key: 'contactVerification.otpVerified' })
    } catch (error) {
      setMobileFeedback({ type: 'error', rawMessage: error?.message || t('contactVerification.otpError') })
    } finally {
      setBusy(false)
    }
  }

  if (loading || !statusData) {
    return null
  }

  const feedbackText = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''
  const mobileFeedbackText = mobileFeedback ? (mobileFeedback.key ? t(mobileFeedback.key) : mobileFeedback.rawMessage) : ''

  return (
    <div className="mt-6 space-y-5 border-t border-[#EAE5DA] pt-5" data-testid="contact-verification-card">
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#0F2747]">{t('contactVerification.emailHeading')}</h3>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${statusData.emailVerified ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-amber-100 text-amber-900'}`}
            data-testid="email-verification-badge"
          >
            {statusData.emailVerified ? t('contactVerification.verified') : t('contactVerification.unverified')}
          </span>
        </div>

        {!statusData.emailVerified && !statusData.enforcement?.requireVerifiedEmail && (
          <p className="mt-2 text-xs leading-relaxed text-[#43545F]">
            {t('contactVerification.compatibilityNote')}
          </p>
        )}

        {feedbackText && (
          <p
            className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
            role={feedback.type === 'error' ? 'alert' : 'status'}
          >
            {feedbackText}
          </p>
        )}

        {!statusData.emailVerified && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              className="inline-flex min-h-10 items-center rounded-lg bg-[#0F2747] px-4 text-xs font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
              disabled={busy}
              onClick={handleSendEmailVerification}
              type="button"
            >
              {busy ? t('contactVerification.sending') : t('contactVerification.sendEmailLink')}
            </button>
            <button
              className="inline-flex min-h-10 items-center rounded-lg border border-[#CFC7B9] bg-white px-3 text-xs font-semibold text-[#0F2747] hover:bg-[#F3EFE6]"
              disabled={busy}
              onClick={() => {
                setEditingEmail(value => !value)
                setFeedback(null)
              }}
              type="button"
            >
              {editingEmail ? t('accountProfile.cancel') : t('contactVerification.changeEmail')}
            </button>
          </div>
        )}

        {editingEmail && (
          <form className="mt-3 flex flex-wrap items-end gap-2" noValidate onSubmit={handleSaveEmail}>
            <label className="min-w-56 flex-1">
              <span className="block text-xs font-semibold text-[#0F2747]">{t('auth.email')}</span>
              <input
                className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                disabled={busy}
                onChange={event => setEmailInput(event.target.value)}
                type="email"
                value={emailInput}
              />
            </label>
            <button
              className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-4 text-xs font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
              disabled={busy}
              type="submit"
            >
              {t('accountProfile.save')}
            </button>
          </form>
        )}
      </div>

      <div className="border-t border-[#EAE5DA] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-[#0F2747]">{t('contactVerification.mobileHeading')}</h3>
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${statusData.mobileVerified ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-amber-100 text-amber-900'}`}
            data-testid="mobile-verification-badge"
          >
            {statusData.mobileVerified ? t('contactVerification.verified') : t('contactVerification.unverified')}
          </span>
        </div>

        {statusData.mobileNumber && (
          <p className="mt-1 text-xs font-medium text-[#0F2747]">{statusData.mobileNumber}</p>
        )}

        {!statusData.mobileVerified && !statusData.enforcement?.requireVerifiedMobile && (
          <p className="mt-2 text-xs leading-relaxed text-[#43545F]">
            {t('contactVerification.mobileCompatibilityNote')}
          </p>
        )}

        {!statusData.delivery?.smsConfigured ? (
          <p className="mt-3 rounded-lg border border-[#EAE5DA] bg-[#FAF8F3] px-3 py-2 text-xs leading-relaxed text-[#43545F]" data-testid="sms-deferred-note">
            {t('contactVerification.mobileDeferredNote')}
          </p>
        ) : (
          <>
            {mobileFeedbackText && (
              <p
                className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${mobileFeedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
                role={mobileFeedback.type === 'error' ? 'alert' : 'status'}
              >
                {mobileFeedbackText}
              </p>
            )}

            <form className="mt-3 flex flex-wrap items-end gap-2" noValidate onSubmit={handleSendOtp}>
              <label className="min-w-52 flex-1">
                <span className="block text-xs font-semibold text-[#0F2747]">{t('googleAuth.mobileLabel')}</span>
                <input
                  autoComplete="tel"
                  className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                  disabled={busy}
                  id="contact-mobile-input"
                  maxLength={20}
                  onChange={event => setMobileInput(event.target.value)}
                  placeholder={t('contactVerification.mobilePlaceholder')}
                  type="tel"
                  value={mobileInput}
                />
              </label>
              <button
                className="inline-flex min-h-10 items-center rounded-lg bg-[#0F2747] px-4 text-xs font-semibold text-white hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                disabled={busy}
                type="submit"
              >
                {t('contactVerification.sendOtp')}
              </button>
            </form>

            {otpRequested && (
              <form className="mt-3 flex flex-wrap items-end gap-2" noValidate onSubmit={handleVerifyOtp}>
                <label className="w-40">
                  <span className="block text-xs font-semibold text-[#0F2747]">{t('contactVerification.otpLabel')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    disabled={busy}
                    id="contact-otp-input"
                    inputMode="numeric"
                    maxLength={6}
                    onChange={event => setOtpInput(event.target.value)}
                    type="text"
                    value={otpInput}
                  />
                </label>
                <button
                  className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-4 text-xs font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                  disabled={busy}
                  type="submit"
                >
                  {t('contactVerification.verifyOtp')}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  )
}
