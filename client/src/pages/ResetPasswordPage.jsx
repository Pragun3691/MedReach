import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { PasswordField } from '../components/FormField.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { resetPassword } from '../lib/api.js'

export function ResetPasswordPage() {
  const { t } = useLanguage()
  const [searchParams] = useSearchParams()
  const [token] = useState(() => (searchParams.get('token') ?? '').trim())
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [confirmVisible, setConfirmVisible] = useState(false)
  const [error, setError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (searchParams.has('token') && typeof window !== 'undefined' && window.history?.replaceState) {
      window.history.replaceState(null, '', window.location.pathname)
    }
  }, [searchParams])

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      setError(t('recovery.resetMissingToken'))
      return
    }
    if (password.length < 12) {
      setError(t('auth.shortPassword'))
      return
    }
    if (password.length > 128) {
      setError(t('auth.longPassword'))
      return
    }
    if (password !== confirmPassword) {
      setError(t('auth.mismatch'))
      return
    }

    setSubmitting(true)
    setError('')
    try {
      const result = await resetPassword({ token, password: password })
      setSuccessMessage(result.message)
      setPassword('')
      setConfirmPassword('')
    } catch (submitError) {
      setError(submitError.message || t('auth.signInError'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthPageFrame variant="editorial">
      <section aria-labelledby="reset-heading" className="auth-workspace">
        <div className="auth-workspace__intro">
          <p>{t('auth.welcome')}</p>
          <h1 id="reset-heading">{t('recovery.resetTitle')}</h1>
          <span>{t('recovery.resetCopy')}</span>
        </div>

        {successMessage && (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900" role="status">
            {successMessage}
          </div>
        )}

        {error && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
            {error}
          </div>
        )}

        {!successMessage && (
          <form className="mt-6 space-y-5" noValidate onSubmit={handleSubmit}>
            <PasswordField
              autoComplete="new-password"
              disabled={submitting}
              hint={t('auth.passwordHint')}
              id="reset-password"
              label={t('auth.password')}
              onChange={event => {
                setPassword(event.target.value)
                setError('')
              }}
              onToggle={() => setVisible(v => !v)}
              toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
              value={password}
              visible={visible}
            />
            <PasswordField
              autoComplete="new-password"
              disabled={submitting}
              id="reset-confirm-password"
              label={t('auth.confirmPassword')}
              onChange={event => {
                setConfirmPassword(event.target.value)
                setError('')
              }}
              onToggle={() => setConfirmVisible(v => !v)}
              toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
              value={confirmPassword}
              visible={confirmVisible}
            />
            <button className="auth-submit" disabled={submitting} type="submit">
              {submitting ? t('recovery.resetting') : t('recovery.resetButton')}
            </button>
          </form>
        )}

        <p className="auth-switch">
          <Link to="/login">{t('recovery.backToLogin')}</Link>
        </p>
      </section>
    </AuthPageFrame>
  )
}
