import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { confirmEmailVerification } from '../lib/api.js'

export function VerifyEmailPage() {
  const { t } = useLanguage()
  const [searchParams] = useSearchParams()
  const [token] = useState(() => (searchParams.get('token') ?? '').trim())
  const [pending, setPending] = useState(false)
  const [verified, setVerified] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (searchParams.has('token') && typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [searchParams])

  async function handleConfirm() {
    if (pending) return
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      setError(t('recovery.resetMissingToken'))
      return
    }
    setPending(true)
    setError('')
    try {
      await confirmEmailVerification(token)
      setVerified(true)
    } catch (verifyError) {
      setError(verifyError.message || t('auth.signInError'))
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthPageFrame variant="editorial">
      <section aria-labelledby="verify-email-heading" className="auth-workspace">
        <div className="auth-workspace__intro">
          <p>{t('auth.welcome')}</p>
          <h1 id="verify-email-heading">{t('recovery.verifyEmailTitle')}</h1>
          <span>{t('recovery.verifyEmailCopy')}</span>
        </div>

        {verified && (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900" role="status">
            {t('recovery.verifyEmailSuccess')}
          </div>
        )}

        {error && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
            {error}
          </div>
        )}

        {!verified && (
          <div className="mt-6">
            <button className="auth-submit" disabled={pending} onClick={handleConfirm} type="button">
              {pending ? t('recovery.verifying') : t('recovery.verifyEmailButton')}
            </button>
          </div>
        )}

        <p className="auth-switch">
          <Link to="/login">{t('recovery.backToLogin')}</Link>
        </p>
      </section>
    </AuthPageFrame>
  )
}
