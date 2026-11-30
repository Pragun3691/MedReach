import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { FormField, inputClassName, PasswordField } from '../components/FormField.jsx'
import { GoogleSignInButton } from '../components/GoogleSignInButton.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { getGoogleAuthConfig, signInWithGoogle } from '../lib/api.js'
import { mapGoogleAuthError } from '../lib/googleAuthErrors.js'
import { isReturnToAllowedForRole, roleAwareReturnTo, safeInternalReturnTo } from '../lib/navigation.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { messages } from '../i18n/messages.js'

function validate(values, t) {
  const errors = {}
  if (!values.email.trim()) errors.email = t('auth.enterEmail')
  else if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) errors.email = t('auth.validEmail')
  if (!values.password) errors.password = t('auth.enterPassword')
  else if (values.password.length > 128) errors.password = t('auth.longPassword')
  return errors
}

export function LoginPage() {
  const { language, t } = useLanguage()
  const { status, currentUser, login, refresh } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const returnTo = safeInternalReturnTo(params.get('returnTo'))
  const registered = params.get('registered')
  const initialPortal = params.get('role') === 'doctor' || registered === 'doctor' ? 'doctor' : 'patient'
  const [portal, setPortal] = useState(initialPortal)
  const [values, setValues] = useState({ email: '', password: '' })
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [googleConfig, setGoogleConfig] = useState({ enabled: false, clientId: null, nonce: null })

  useEffect(() => {
    if (status === 'authenticated' && currentUser) {
      if (currentUser.role === 'patient' && currentUser.onboardingRequired) {
        const onboardingQuery = isReturnToAllowedForRole(returnTo, 'patient') && returnTo !== '/'
          ? `?${new URLSearchParams({ returnTo }).toString()}`
          : ''
        navigate(`/google/onboarding${onboardingQuery}`, { replace: true })
        return
      }
      if (currentUser.role === 'doctor' && currentUser.onboardingRequired) {
        navigate('/doctor/google/onboarding', { replace: true })
        return
      }
      navigate(roleAwareReturnTo(returnTo, currentUser.role), { replace: true })
    }
  }, [currentUser, navigate, returnTo, status])

  const refreshGoogleConfig = async () => {
    try {
      const config = await getGoogleAuthConfig()
      if (config?.enabled && config?.clientId) {
        setGoogleConfig(config)
      }
    } catch {
      // Ignore refresh failure if Google auth is unavailable.
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    getGoogleAuthConfig(controller.signal)
      .then(config => {
        if (config?.enabled && config?.clientId) {
          setGoogleConfig(config)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  async function handleGoogleCredential(credential) {
    if (submitting) return
    setSubmitting(true)
    setApiError('')
    try {
      const result = await signInWithGoogle(credential, portal)
      await refresh?.()
      const resolvedRole = result?.user?.role || portal
      if (result.status === 'ONBOARDING_REQUIRED') {
        if (resolvedRole === 'doctor') {
          navigate('/doctor/google/onboarding', { replace: true })
        } else {
          const onboardingQuery = isReturnToAllowedForRole(returnTo, 'patient') && returnTo !== '/'
            ? `?${new URLSearchParams({ returnTo }).toString()}`
            : ''
          navigate(`/google/onboarding${onboardingQuery}`, { replace: true })
        }
      } else {
        navigate(roleAwareReturnTo(returnTo, resolvedRole), { replace: true })
      }
    } catch (error) {
      setApiError(mapGoogleAuthError(error, t))
      await refreshGoogleConfig()
    } finally {
      setSubmitting(false)
    }
  }

  function switchPortal(nextPortal) {
    setPortal(nextPortal)
    setApiError('')
  }

  function handleTabKeyDown(event) {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      switchPortal(portal === 'patient' ? 'doctor' : 'patient')
    }
  }

  function update(field, value) {
    setValues(current => ({ ...current, [field]: value }))
    setErrors(current => ({ ...current, [field]: undefined }))
    setApiError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    const nextErrors = validate(values, t)

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setSubmitting(true)
    setApiError('')

    try {
      const user = await login({ email: values.email, password: values.password })
      navigate(roleAwareReturnTo(returnTo, user?.role), { replace: true })
    } catch (error) {
      if (error.code === 'INVALID_CREDENTIALS') {
        setApiError(t('auth.invalidCredentials'))
      } else if (error.code === 'ACCOUNT_DISABLED') {
        setApiError(t('auth.disabled'))
      } else if (error.code === 'VALIDATION_ERROR') {
        setApiError(t('auth.review'))
      } else {
        setApiError(t('auth.signInError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const registerParams = new URLSearchParams({ role: portal })
  if (isReturnToAllowedForRole(returnTo, portal) && returnTo !== '/') registerParams.set('returnTo', returnTo)
  const registerUrl = `/register?${registerParams.toString()}`
  const bookingReturnUrl = new URL(returnTo, 'https://medreach.local')
  const hasBookingContext = /^\/doctors\/\d+$/.test(bookingReturnUrl.pathname)
    && bookingReturnUrl.searchParams.has('date')
    && bookingReturnUrl.searchParams.has('slot')

  const loginSidebar = {
    eyebrow: t('authFlow.loginSidebarEyebrow'),
    title: t('authFlow.loginSidebarTitle'),
    copy: t('authFlow.loginSidebarCopy'),
    items: (messages[language]?.authFlow ?? messages.en.authFlow).loginSidebarItems,
  }

  return (
    <AuthPageFrame sidebar={loginSidebar} variant="editorial">
      <section
        aria-labelledby="login-form-heading"
        className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-5 shadow-[0_14px_35px_-28px_rgba(15,39,71,0.35)] sm:p-7"
      >
        <div
          aria-label={t('authFlow.roleTabsLabel')}
          className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-[#D9D1C5] bg-[#F3EFE6] p-1"
          role="tablist"
        >
          {['patient', 'doctor'].map(roleKey => {
            const selected = portal === roleKey
            return (
              <button
                aria-controls={`login-panel-${roleKey}`}
                aria-selected={selected}
                className={`min-h-11 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${selected ? 'bg-[#0F2747] text-white shadow-xs' : 'text-[#43545F] hover:text-[#0F2747]'}`}
                id={`login-tab-${roleKey}`}
                key={roleKey}
                onClick={() => switchPortal(roleKey)}
                onKeyDown={handleTabKeyDown}
                role="tab"
                tabIndex={selected ? 0 : -1}
                type="button"
              >
                {roleKey === 'patient' ? t('authFlow.patientTab') : t('authFlow.doctorTab')}
              </button>
            )
          })}
        </div>

        <div
          aria-labelledby={`login-tab-${portal}`}
          id={`login-panel-${portal}`}
          role="tabpanel"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('auth.welcome')}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F2747]" id="login-form-heading">
              {portal === 'doctor' ? t('authFlow.doctorSignInTitle') : t('auth.signInTitle')}
            </h1>
            <p className="mt-1 text-sm leading-6 text-[#43545F]">
              {portal === 'doctor' ? t('authFlow.doctorSignInCopy') : t('auth.signInCopy')}
            </p>
            <p className="mt-2 text-xs text-[#5B6B76]">{t('authFlow.requiredLegend')}</p>
          </div>

          {hasBookingContext && portal === 'patient' && (
            <div className="auth-context" role="status">
              <p>{t('auth.waiting')}</p>
              <span>{t('auth.waitingCopy')}</span>
            </div>
          )}

          {registered && (
            <div className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900" role="status">
              {registered === 'doctor'
                ? t('authFlow.doctorCreated')
                : t('auth.patientCreated')}
            </div>
          )}

          {apiError && (
            <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
              {apiError}
            </div>
          )}

          <form className="mt-5 space-y-4" noValidate onSubmit={handleSubmit}>
            <FormField error={errors.email} id="login-email" label={t('auth.email')} required>
              <input
                aria-describedby={errors.email ? 'login-email-error' : undefined}
                aria-invalid={Boolean(errors.email)}
                autoComplete="email"
                className={inputClassName}
                disabled={submitting}
                id="login-email"
                onChange={event => update('email', event.target.value)}
                placeholder="you@example.com"
                required
                type="email"
                value={values.email}
              />
            </FormField>
            <PasswordField
              autoComplete="current-password"
              disabled={submitting}
              error={errors.password}
              id="login-password"
              label={t('auth.password')}
              onChange={event => update('password', event.target.value)}
              onToggle={() => setPasswordVisible(value => !value)}
              value={values.password}
              visible={passwordVisible}
              toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
            />
            <div className="flex justify-end">
              <Link className="text-xs font-semibold text-[#2C7A68] hover:underline" to="/forgot-password">
                {t('recovery.forgotPasswordLink')}
              </Link>
            </div>
            <button
              className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#0F2747] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:cursor-not-allowed disabled:opacity-60"
              disabled={submitting}
              type="submit"
            >
              {submitting ? t('auth.signingIn') : t('auth.signIn')}
            </button>
          </form>

          {googleConfig.enabled && (
            <div className="mt-5 space-y-3">
              <div className="flex items-center gap-3 text-xs text-[#5B6B76]">
                <span className="h-px flex-1 bg-[#E5DEC9]" />
                <span>{t('googleAuth.orDivider')}</span>
                <span className="h-px flex-1 bg-[#E5DEC9]" />
              </div>
              <GoogleSignInButton
                config={googleConfig}
                disabled={submitting}
                onCredential={handleGoogleCredential}
                onError={setApiError}
              />
            </div>
          )}

          <p className="mt-5 border-t border-[#EAE5DA] pt-4 text-sm text-[#43545F]">
            {t('auth.newUser')}{' '}
            <Link className="font-semibold text-[#2C7A68] hover:underline" to={registerUrl}>
              {portal === 'doctor' ? t('authFlow.createDoctorAccount') : t('auth.createAccount')}
            </Link>
          </p>
          <p className="mt-2 text-xs leading-5 text-[#5B6B76]">{t('authFlow.adminHint')}</p>
        </div>
      </section>
    </AuthPageFrame>
  )
}
