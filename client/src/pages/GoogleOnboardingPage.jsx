import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { DateOfBirthField } from '../components/DateOfBirthField.jsx'
import { FormField, inputClassName } from '../components/FormField.jsx'
import { IndianLocationFields } from '../components/IndianLocationFields.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { messages } from '../i18n/messages.js'
import { completeGoogleOnboarding } from '../lib/api.js'
import { validateDateOfBirthValue } from '../lib/dateOfBirth.js'
import { roleAwareReturnTo, safeInternalReturnTo } from '../lib/navigation.js'

const genders = ['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']

function isValidIndianMobile(value) {
  const digits = value.trim().replace(/[\s()-]/g, '')
    .replace(/^\+91/, '')
    .replace(/^91(?=\d{10}$)/, '')
    .replace(/^0(?=\d{10}$)/, '')
  return /^[6-9]\d{9}$/.test(digits)
}

export function GoogleOnboardingPage() {
  const { language, t } = useLanguage()
  const { currentUser, refresh } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const returnTo = safeInternalReturnTo(params.get('returnTo'))
  const destination = roleAwareReturnTo(returnTo, 'patient')

  const [values, setValues] = useState({
    fullName: currentUser?.fullName ?? '',
    mobileNumber: '',
    dateOfBirth: '',
    gender: '',
    state: '',
    district: '',
    city: '',
  })
  const [dobIncomplete, setDobIncomplete] = useState(false)
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (currentUser && !currentUser.onboardingRequired) {
      navigate(destination, { replace: true })
    }
  }, [currentUser, destination, navigate])

  function validate(nextValues = values, nextDobIncomplete = dobIncomplete) {
    const nextErrors = {}
    if (nextValues.fullName.trim().length < 2 || nextValues.fullName.trim().length > 120) {
      nextErrors.fullName = t('auth.enterName')
    }
    if (!isValidIndianMobile(nextValues.mobileNumber)) {
      nextErrors.mobileNumber = t('googleAuth.mobileInvalid')
    }
    if (!nextValues.dateOfBirth && !nextDobIncomplete) {
      nextErrors.dateOfBirth = t('accountProfile.dobIncomplete')
    } else {
      const dobErr = validateDateOfBirthValue(nextValues.dateOfBirth, { incomplete: nextDobIncomplete, t })
      if (dobErr) nextErrors.dateOfBirth = dobErr
    }
    if (!nextValues.district.trim()) {
      nextErrors.district = t('googleAuth.districtRequired')
    }
    return nextErrors
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return

    const nextErrors = validate(values, dobIncomplete)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) {
      return
    }

    setSubmitting(true)
    setApiError('')
    try {
      await completeGoogleOnboarding({
        fullName: values.fullName.trim(),
        mobileNumber: values.mobileNumber.trim(),
        dateOfBirth: values.dateOfBirth,
        ...(values.gender ? { gender: values.gender } : {}),
        ...(values.state ? { state: values.state } : {}),
        district: values.district.trim(),
        ...(values.city.trim() ? { city: values.city.trim() } : {}),
      })
      await refresh?.()
      navigate(destination, { replace: true })
    } catch (error) {
      if (error?.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
        const mapped = Object.fromEntries(error.details.map(item => [item.field, item.message]))
        setErrors(current => ({ ...current, ...mapped }))
        setApiError(t('auth.validationReview'))
      } else {
        setApiError(error?.message || t('accountProfile.saveError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const sidebar = {
    eyebrow: t('googleAuth.onboardingSidebarEyebrow'),
    title: t('googleAuth.onboardingSidebarTitle'),
    copy: t('googleAuth.onboardingSidebarCopy'),
    items: (messages[language]?.googleAuth ?? messages.en.googleAuth).onboardingSidebarItems,
  }

  return (
    <AuthPageFrame sidebar={sidebar} variant="editorial">
      <section
        aria-labelledby="google-onboarding-heading"
        className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-5 shadow-[0_14px_35px_-28px_rgba(15,39,71,0.35)] sm:p-7"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">
          {t('googleAuth.onboardingEyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F2747]" id="google-onboarding-heading">
          {t('googleAuth.onboardingTitle')}
        </h1>
        <p className="mt-1 text-sm leading-6 text-[#43545F]">
          {t('googleAuth.onboardingCopy')}
        </p>
        <p className="mt-2 text-xs text-[#5B6B76]">{t('authFlow.requiredLegend')}</p>

        {apiError && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
            {apiError}
          </div>
        )}

        <form className="mt-5 space-y-4" noValidate onSubmit={handleSubmit}>
          <FormField error={errors.fullName} id="onboarding-fullName" label={t('auth.fullName')} required>
            <input
              aria-describedby={errors.fullName ? 'onboarding-fullName-error' : undefined}
              aria-invalid={Boolean(errors.fullName)}
              className={inputClassName}
              disabled={submitting}
              id="onboarding-fullName"
              maxLength={120}
              onChange={event => {
                const next = { ...values, fullName: event.target.value }
                setValues(next)
                setErrors(current => ({ ...current, fullName: undefined }))
              }}
              required
              type="text"
              value={values.fullName}
            />
          </FormField>

          <FormField
            error={errors.mobileNumber}
            hint={t('googleAuth.mobileHint')}
            id="onboarding-mobileNumber"
            label={t('googleAuth.mobileLabel')}
            required
          >
            <input
              aria-describedby={errors.mobileNumber ? 'onboarding-mobileNumber-error' : 'onboarding-mobileNumber-hint'}
              aria-invalid={Boolean(errors.mobileNumber)}
              autoComplete="tel"
              className={inputClassName}
              disabled={submitting}
              id="onboarding-mobileNumber"
              maxLength={20}
              onChange={event => {
                setValues(current => ({ ...current, mobileNumber: event.target.value }))
                setErrors(current => ({ ...current, mobileNumber: undefined }))
              }}
              placeholder={t('googleAuth.mobilePlaceholder')}
              required
              type="tel"
              value={values.mobileNumber}
            />
          </FormField>

          <DateOfBirthField
            disabled={submitting}
            error={errors.dateOfBirth}
            id="onboarding-dateOfBirth"
            label={t('accountProfile.dateOfBirth')}
            onChange={(nextValue, state) => {
              const nextIncomplete = Boolean(state?.incomplete)
              setDobIncomplete(nextIncomplete)
              setValues(current => ({ ...current, dateOfBirth: nextValue }))
              setErrors(current => ({
                ...current,
                dateOfBirth: validateDateOfBirthValue(nextValue, { incomplete: nextIncomplete, t }),
              }))
            }}
            required
            value={values.dateOfBirth}
          />

          <FormField error={errors.gender} id="onboarding-gender" label={t('accountProfile.gender')}>
            <select
              aria-describedby={errors.gender ? 'onboarding-gender-error' : undefined}
              aria-invalid={Boolean(errors.gender)}
              className={inputClassName}
              disabled={submitting}
              id="onboarding-gender"
              onChange={event => {
                setValues(current => ({ ...current, gender: event.target.value }))
                setErrors(current => ({ ...current, gender: undefined }))
              }}
              value={values.gender}
            >
              <option value="">{t('accountProfile.notSpecified')}</option>
              {genders.map(option => (
                <option key={option} value={option}>
                  {option === 'male'
                    ? t('accountProfile.genderMale')
                    : option === 'female'
                      ? t('accountProfile.genderFemale')
                      : option === 'non-binary'
                        ? t('accountProfile.genderNonBinary')
                        : option === 'other'
                          ? t('accountProfile.genderOther')
                          : t('accountProfile.genderPreferNot')}
                </option>
              ))}
            </select>
          </FormField>

          <IndianLocationFields
            cityError={errors.city}
            cityLabel={t('accountProfile.city')}
            cityValue={values.city}
            disabled={submitting}
            districtError={errors.district}
            districtLabel={`${t('accountProfile.district')} *`}
            districtValue={values.district}
            idPrefix="onboarding"
            onChange={({ state, district, city }) => {
              setValues(current => ({ ...current, state, district, city }))
              setErrors(current => ({ ...current, district: undefined, city: undefined }))
            }}
            stateValue={values.state}
          />

          <button
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#226152] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2747] disabled:opacity-60"
            disabled={submitting}
            type="submit"
          >
            {submitting ? t('googleAuth.completingButton') : t('googleAuth.completeButton')}
          </button>
        </form>
      </section>
    </AuthPageFrame>
  )
}
