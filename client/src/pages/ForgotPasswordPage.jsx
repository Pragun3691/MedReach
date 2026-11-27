import { useState } from 'react'
import { Link } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { FormField, inputClassName } from '../components/FormField.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { requestPasswordReset } from '../lib/api.js'

export function ForgotPasswordPage() {
  const { t } = useLanguage()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    const trimmed = email.trim()
    if (!trimmed) {
      setError(t('auth.enterEmail'))
      return
    }
    if (!/^\S+@\S+\.\S+$/.test(trimmed)) {
      setError(t('auth.validEmail'))
      return
    }

    setSubmitting(true)
    setError('')
    setStatusMessage('')
    try {
      const result = await requestPasswordReset(trimmed)
      setStatusMessage(result.message)
    } catch (requestError) {
      if (requestError.code === 'DELIVERY_PROVIDER_UNAVAILABLE') {
        setError(t('recovery.providerUnavailable'))
      } else {
        setError(requestError.message || t('auth.signInError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthPageFrame variant="editorial">
      <section aria-labelledby="forgot-heading" className="auth-workspace">
        <div className="auth-workspace__intro">
          <p>{t('auth.welcome')}</p>
          <h1 id="forgot-heading">{t('recovery.forgotTitle')}</h1>
          <span>{t('recovery.forgotCopy')}</span>
        </div>

        {statusMessage && (
          <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900" role="status">
            {statusMessage}
          </div>
        )}

        {error && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
            {error}
          </div>
        )}

        <form className="mt-6 space-y-5" noValidate onSubmit={handleSubmit}>
          <FormField error={undefined} id="forgot-email" label={t('auth.email')}>
            <input
              autoComplete="email"
              className={inputClassName}
              disabled={submitting}
              id="forgot-email"
              onChange={event => {
                setEmail(event.target.value)
                setError('')
              }}
              placeholder="you@example.com"
              required
              type="email"
              value={email}
            />
          </FormField>
          <button className="auth-submit" disabled={submitting} type="submit">
            {submitting ? t('recovery.sending') : t('recovery.sendResetLink')}
          </button>
        </form>

        <p className="auth-switch">
          <Link to="/login">{t('recovery.backToLogin')}</Link>
        </p>
      </section>
    </AuthPageFrame>
  )
}
