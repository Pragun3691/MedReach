import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { DateOfBirthField } from '../components/DateOfBirthField.jsx'
import { FormField, inputClassName, PasswordField } from '../components/FormField.jsx'
import { GoogleSignInButton } from '../components/GoogleSignInButton.jsx'
import { IndianLocationFields } from '../components/IndianLocationFields.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { messages, specializationDisplayName } from '../i18n/messages.js'
import { getGoogleAuthConfig, listSpecializations, registerDoctorAccount, registerPatientAccount, signInWithGoogle } from '../lib/api.js'
import { validateDateOfBirthValue } from '../lib/dateOfBirth.js'
import { mapGoogleAuthError } from '../lib/googleAuthErrors.js'
import { isReturnToAllowedForRole, roleAwareReturnTo, safeInternalReturnTo } from '../lib/navigation.js'
import { validateCredentials } from '../lib/verification.js'

const initialPatient = {
  fullName: '',
  email: '',
  password: '',
  confirmPassword: '',
  dateOfBirth: '',
  gender: '',
  state: '',
  city: '',
  district: '',
  bloodGroup: '',
  allergies: '',
}

const initialDoctor = {
  fullName: '',
  email: '',
  password: '',
  confirmPassword: '',
  qualification: '',
  registrationNumber: '',
  issuingAuthority: '',
  experienceYears: '',
  specializationIds: [],
  bio: '',
  clinicName: '',
  clinicState: '',
  clinicCity: '',
  clinicDistrict: '',
  defaultFee: '',
}

const patientStepFields = {
  1: ['fullName', 'password', 'confirmPassword'],
  2: ['email'],
  3: ['dateOfBirth', 'gender', 'city', 'district'],
  4: ['bloodGroup', 'allergies'],
  5: [],
}

const doctorStepFields = {
  1: ['fullName', 'password', 'confirmPassword'],
  2: ['email'],
  3: ['qualification', 'experienceYears', 'specializationIds'],
  4: ['registrationNumber', 'issuingAuthority'],
  5: [],
  6: ['clinicName', 'clinicCity', 'clinicDistrict', 'defaultFee', 'bio'],
  7: [],
}

const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']
const genders = ['male', 'female', 'non-binary', 'other', 'prefer_not_to_say']

function optional(value) {
  const normalized = value.trim()
  return normalized || undefined
}

function validateAccountFields(values, t) {
  const errors = {}
  if (values.fullName.trim().length < 2) errors.fullName = t('auth.enterName')
  if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) errors.email = t('auth.validEmail')
  if (values.password.length < 12) errors.password = t('auth.shortPassword')
  else if (values.password.length > 128) errors.password = t('auth.longPassword')
  if (!values.confirmPassword) errors.confirmPassword = t('auth.confirmRequired')
  else if (values.confirmPassword !== values.password) errors.confirmPassword = t('auth.mismatch')
  return errors
}

function validatePatient(values, t, dobIncomplete = false) {
  const errors = validateAccountFields(values, t)
  const dobError = validateDateOfBirthValue(values.dateOfBirth, { incomplete: dobIncomplete, t })
  if (dobError) errors.dateOfBirth = dobError
  return errors
}

function validateDoctor(values, t) {
  const errors = { ...validateAccountFields(values, t), ...validateCredentials(values) }
  if (values.qualification.trim().length < 2) errors.qualification = t('authFlow.qualificationError')
  const experience = Number(values.experienceYears)
  if (values.experienceYears === '' || !Number.isInteger(experience) || experience < 0 || experience > 80) {
    errors.experienceYears = t('authFlow.experienceError')
  }
  if (values.specializationIds.length === 0) errors.specializationIds = t('authFlow.specializationError')
  if (values.defaultFee !== '' && (Number(values.defaultFee) < 0 || Number(values.defaultFee) > 100000)) {
    errors.defaultFee = t('authFlow.feeError')
  }
  return errors
}

function findEarliestStepWithError(stepMap, fieldErrors) {
  const stepNumbers = Object.keys(stepMap).map(Number).sort((a, b) => a - b)
  for (const stepNum of stepNumbers) {
    if (stepMap[stepNum].some(field => fieldErrors[field])) {
      return stepNum
    }
  }
  return 1
}

export function RegisterPage() {
  const { language, t } = useLanguage()
  const authContext = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const role = searchParams.get('role') === 'doctor' ? 'doctor' : 'patient'
  const returnTo = safeInternalReturnTo(searchParams.get('returnTo'))
  const [patient, setPatient] = useState(initialPatient)
  const [doctor, setDoctor] = useState(initialDoctor)
  const [dobIncomplete, setDobIncomplete] = useState(false)
  const [patientErrors, setPatientErrors] = useState({})
  const [doctorErrors, setDoctorErrors] = useState({})
  const [patientApiError, setPatientApiError] = useState('')
  const [doctorApiError, setDoctorApiError] = useState('')
  const [patientStep, setPatientStep] = useState(1)
  const [doctorStep, setDoctorStep] = useState(1)
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [confirmPasswordVisible, setConfirmPasswordVisible] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submissionPending = useRef(false)
  const [specializations, setSpecializations] = useState([])
  const [specializationError, setSpecializationError] = useState('')
  const [googleConfig, setGoogleConfig] = useState({ enabled: false, clientId: null, nonce: null })

  useEffect(() => {
    const controller = new AbortController()
    Promise.resolve(getGoogleAuthConfig?.(controller.signal))
      .then(config => {
        if (config?.enabled && config?.clientId) {
          setGoogleConfig(config)
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    listSpecializations(controller.signal)
      .then(data => setSpecializations(data.items))
      .catch(error => {
        if (error.name !== 'AbortError') setSpecializationError(t('authFlow.specializationsLoadError'))
      })
    return () => controller.abort()
  }, [t])

  const values = role === 'doctor' ? doctor : patient
  const setValues = role === 'doctor' ? setDoctor : setPatient
  const errors = role === 'doctor' ? doctorErrors : patientErrors
  const setErrors = role === 'doctor' ? setDoctorErrors : setPatientErrors
  const apiError = role === 'doctor' ? doctorApiError : patientApiError
  const setApiError = role === 'doctor' ? setDoctorApiError : setPatientApiError
  const currentStep = role === 'doctor' ? doctorStep : patientStep
  const setStep = role === 'doctor' ? setDoctorStep : setPatientStep
  const stepMap = role === 'doctor' ? doctorStepFields : patientStepFields
  const flowMessages = messages[language]?.authFlow ?? messages.en.authFlow
  const stepTitles = role === 'doctor' ? flowMessages.doctorSteps : flowMessages.patientSteps
  const totalSteps = stepTitles.length

  function validate(nextValues, nextDobIncomplete = dobIncomplete) {
    return role === 'doctor' ? validateDoctor(nextValues, t) : validatePatient(nextValues, t, nextDobIncomplete)
  }

  function scrollToStepHeading() {
    requestAnimationFrame(() => {
      const heading = document.getElementById('register-form-heading')
      heading?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
      heading?.focus({ preventScroll: true })
    })
  }

  function focusFirstInvalid(nextErrors) {
    requestAnimationFrame(() => {
      const target = [...document.querySelectorAll('[id^="register-"]')]
        .find(element => nextErrors[element.id.slice('register-'.length)])
      const control = target?.id === 'register-specializationIds' || target?.id === 'register-dateOfBirth'
        ? target.querySelector('input, select') ?? target
        : target
      control?.focus()
    })
  }

  function blur(field) {
    const nextErrors = validate(values)
    setErrors(current => Object.hasOwn(current, field) ? current : { ...current, [field]: nextErrors[field] })
  }

  function update(field, value) {
    const nextErrors = validate({ ...values, [field]: value })
    setValues(current => ({ ...current, [field]: value }))
    setErrors(current => ({
      ...current,
      ...(Object.hasOwn(current, field) ? { [field]: nextErrors[field] } : {}),
      ...(field === 'password' && Object.hasOwn(current, 'confirmPassword')
        ? { confirmPassword: nextErrors.confirmPassword } : {}),
    }))
    setApiError('')
  }

  function toggleSpecialization(id) {
    const selected = doctor.specializationIds.includes(id)
    update('specializationIds', selected
      ? doctor.specializationIds.filter(value => value !== id)
      : [...doctor.specializationIds, id])
  }

  function goToNextStep() {
    const fieldsForStep = stepMap[currentStep] ?? []
    const allErrors = validate(values)
    const stepErrors = Object.fromEntries(fieldsForStep.map(field => [field, allErrors[field]]))

    setErrors(current => ({ ...current, ...stepErrors }))

    if (fieldsForStep.some(field => stepErrors[field])) {
      focusFirstInvalid(stepErrors)
      return
    }

    setApiError('')
    setStep(Math.min(totalSteps, currentStep + 1))
    scrollToStepHeading()
  }

  function goToPreviousStep() {
    setApiError('')
    setStep(Math.max(1, currentStep - 1))
    scrollToStepHeading()
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submissionPending.current) return

    if (currentStep < totalSteps) {
      goToNextStep()
      return
    }

    const nextErrors = validate(values)
    setErrors(Object.fromEntries(Object.keys(values).map(field => [field, nextErrors[field]])))

    if (Object.keys(nextErrors).length > 0) {
      setStep(findEarliestStepWithError(stepMap, nextErrors))
      focusFirstInvalid(nextErrors)
      return
    }

    submissionPending.current = true
    setSubmitting(true)
    setApiError('')

    try {
      if (role === 'patient') {
        await registerPatientAccount({
          fullName: patient.fullName,
          email: patient.email,
          password: patient.password,
          ...(patient.dateOfBirth ? { dateOfBirth: patient.dateOfBirth } : {}),
          ...(patient.gender ? { gender: patient.gender } : {}),
          ...(optional(patient.state) ? { state: optional(patient.state) } : {}),
          ...(optional(patient.city) ? { city: optional(patient.city) } : {}),
          ...(optional(patient.district) ? { district: optional(patient.district) } : {}),
          ...(patient.bloodGroup ? { bloodGroup: patient.bloodGroup } : {}),
          ...(optional(patient.allergies) ? { allergies: optional(patient.allergies) } : {}),
        })
      } else {
        await registerDoctorAccount({
          fullName: doctor.fullName,
          email: doctor.email,
          password: doctor.password,
          qualification: doctor.qualification,
          registrationNumber: doctor.registrationNumber.trim(),
          issuingAuthority: doctor.issuingAuthority.trim(),
          experienceYears: Number(doctor.experienceYears),
          specializationIds: doctor.specializationIds,
          bio: optional(doctor.bio),
          clinicName: optional(doctor.clinicName),
          clinicState: optional(doctor.clinicState),
          clinicCity: optional(doctor.clinicCity),
          clinicDistrict: optional(doctor.clinicDistrict),
          defaultFee: doctor.defaultFee === '' ? undefined : Number(doctor.defaultFee),
        })
      }

      const safeReturn = isReturnToAllowedForRole(returnTo, role) && returnTo !== '/' ? returnTo : null
      const loginParams = new URLSearchParams({ registered: role })
      if (safeReturn) loginParams.set('returnTo', safeReturn)
      navigate(`/login?${loginParams.toString()}`, { replace: true })
    } catch (error) {
      if (error.code === 'EMAIL_IN_USE') {
        setErrors({ email: t('auth.emailUsed') })
        setApiError(t('auth.emailUsedCopy'))
        setStep(2)
        focusFirstInvalid({ email: true })
      } else if (error.code === 'MOBILE_IN_USE') {
        setApiError(t('auth.mobileUsed'))
        setStep(2)
      } else if (error.code === 'CREDENTIALS_IN_USE') {
        setApiError(t('authFlow.credentialsInUse'))
        setStep(4)
        focusFirstInvalid({ registrationNumber: true })
      } else if (error.code === 'INVALID_SPECIALIZATION') {
        setErrors({ specializationIds: t('authFlow.specializationUnavailable') })
        setApiError(t('authFlow.specializationUnavailableCopy'))
        setStep(3)
        focusFirstInvalid({ specializationIds: true })
      } else if (error.code === 'VALIDATION_ERROR') {
        const fieldErrors = Object.fromEntries(
          error.details.map(detail => [detail.field.split('.')[0], detail.message]),
        )
        setErrors(fieldErrors)
        setApiError(t('auth.validationReview'))
        setStep(findEarliestStepWithError(stepMap, fieldErrors))
        focusFirstInvalid(fieldErrors)
      } else if (error.code === 'RATE_LIMIT_EXCEEDED' || error.status === 429) {
        setApiError(t('auth.rateLimited'))
      } else if (error.uncertainOutcome) {
        setApiError(t('auth.registerUncertain'))
      } else {
        setApiError(t('auth.registerError'))
      }
    } finally {
      submissionPending.current = false
      setSubmitting(false)
    }
  }

  const field = (name, label, options = {}) => (
    <FormField error={errors[name]} id={`register-${name}`} label={label} hint={options.hint} required={options.required !== false}>
      <input
        aria-describedby={errors[name] ? `register-${name}-error` : options.hint ? `register-${name}-hint` : undefined}
        aria-invalid={Boolean(errors[name])}
        autoComplete={options.autoComplete}
        className={inputClassName}
        disabled={submitting}
        id={`register-${name}`}
        max={options.max}
        maxLength={options.maxLength}
        min={options.min}
        onChange={event => update(name, event.target.value)}
        onBlur={() => blur(name)}
        placeholder={options.placeholder}
        required={options.required !== false}
        type={options.type ?? 'text'}
        value={values[name]}
      />
    </FormField>
  )

  const roleReturnTo = isReturnToAllowedForRole(returnTo, role) && returnTo !== '/' ? returnTo : null
  const loginUrl = `/login?${new URLSearchParams({ role, ...(roleReturnTo ? { returnTo: roleReturnTo } : {}) }).toString()}`

  async function handleGoogleCredential(credential) {
    if (submitting) return
    setSubmitting(true)
    setApiError('')
    try {
      const result = await signInWithGoogle(credential, role)
      await authContext?.refresh?.()
      const resolvedRole = result?.user?.role || role
      if (result.status === 'ONBOARDING_REQUIRED') {
        if (resolvedRole === 'doctor') {
          navigate('/doctor/google/onboarding', { replace: true })
        } else {
          const onboardingQuery = roleReturnTo ? `?${new URLSearchParams({ returnTo: roleReturnTo }).toString()}` : ''
          navigate(`/google/onboarding${onboardingQuery}`, { replace: true })
        }
      } else {
        navigate(roleAwareReturnTo(returnTo, resolvedRole), { replace: true })
      }
    } catch (error) {
      setApiError(mapGoogleAuthError(error, t))
      try {
        const refreshed = await getGoogleAuthConfig?.()
        if (refreshed?.enabled && refreshed?.clientId) setGoogleConfig(refreshed)
      } catch {
        // Ignore refresh error.
      }
    } finally {
      setSubmitting(false)
    }
  }
  const doctorParams = new URLSearchParams({ role: 'doctor' })
  if (isReturnToAllowedForRole(returnTo, 'doctor') && returnTo !== '/') doctorParams.set('returnTo', returnTo)
  const doctorRegisterUrl = `/register?${doctorParams.toString()}`

  const patientParams = new URLSearchParams({ role: 'patient' })
  if (isReturnToAllowedForRole(returnTo, 'patient') && returnTo !== '/') patientParams.set('returnTo', returnTo)
  const patientRegisterUrl = `/register?${patientParams.toString()}`

  function genderLabel(value) {
    if (!value) return t('authFlow.notProvided')
    if (value === 'male') return t('accountProfile.genderMale')
    if (value === 'female') return t('accountProfile.genderFemale')
    if (value === 'non-binary') return t('accountProfile.genderNonBinary')
    if (value === 'other') return t('accountProfile.genderOther')
    return t('accountProfile.genderPreferNot')
  }

  const registerSidebar = role === 'doctor'
    ? {
        eyebrow: t('authFlow.doctorSidebarEyebrow'),
        title: t('authFlow.doctorSidebarTitle'),
        copy: t('authFlow.doctorSidebarCopy'),
        items: flowMessages.doctorSidebarItems ?? messages.en.authFlow.doctorSidebarItems,
      }
    : {
        eyebrow: t('authFlow.patientSidebarEyebrow'),
        title: t('authFlow.patientSidebarTitle'),
        copy: t('authFlow.patientSidebarCopy'),
        items: flowMessages.patientSidebarItems ?? messages.en.authFlow.patientSidebarItems,
      }

  return (
    <AuthPageFrame sidebar={registerSidebar} variant={role === 'doctor' ? 'professional' : 'editorial'}>
      <section
        aria-labelledby="register-form-heading"
        className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-5 shadow-[0_14px_35px_-28px_rgba(15,39,71,0.35)] sm:p-7"
      >
        <div
          aria-label={t('authFlow.roleTabsLabel')}
          className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-[#D9D1C5] bg-[#F3EFE6] p-1"
          role="tablist"
        >
          <Link
            aria-selected={role === 'patient'}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${role === 'patient' ? 'bg-[#0F2747] text-white shadow-xs' : 'text-[#43545F] hover:text-[#0F2747]'}`}
            role="tab"
            to={patientRegisterUrl}
          >
            {t('authFlow.patientTab')}
          </Link>
          <Link
            aria-selected={role === 'doctor'}
            className={`flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${role === 'doctor' ? 'bg-[#0F2747] text-white shadow-xs' : 'text-[#43545F] hover:text-[#0F2747]'}`}
            role="tab"
            to={doctorRegisterUrl}
          >
            {t('authFlow.doctorTab')}
          </Link>
        </div>

        <div className="mb-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#2C7A68]">
            <span>{role === 'doctor' ? t('authFlow.doctorTab') : t('auth.join')}</span>
            <span>{t('authFlow.stepProgress', { step: currentStep, total: totalSteps })}</span>
          </div>
          <div aria-hidden="true" className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E5DEC9]">
            <div
              className="h-full rounded-full bg-[#2C7A68] transition-[width] duration-200"
              style={{ width: `${Math.round((currentStep / totalSteps) * 100)}%` }}
            />
          </div>
          <ol className="mt-3 flex flex-wrap gap-1.5" aria-label={stepTitles[currentStep - 1]}>
            {stepTitles.map((title, index) => {
              const stepNum = index + 1
              const active = stepNum === currentStep
              const completed = stepNum < currentStep
              return (
                <li
                  aria-current={active ? 'step' : undefined}
                  key={title}
                >
                  {completed ? (
                    <button
                      className="rounded-full border border-[#2C7A68]/35 bg-[#E4EFE9] px-2.5 py-1 text-[11px] font-medium text-[#174E43] transition-colors hover:bg-[#D4E7DD] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                      disabled={submitting}
                      onClick={() => {
                        setApiError('')
                        setStep(stepNum)
                        scrollToStepHeading()
                      }}
                      type="button"
                    >
                      {stepNum}. {title}
                    </button>
                  ) : (
                    <span
                      className={`inline-block rounded-full border px-2.5 py-1 text-[11px] font-medium ${active ? 'border-[#0F2747] bg-[#0F2747] text-white' : 'border-[#D9D1C5] bg-[#F8F6F1] text-[#5B6B76]'}`}
                    >
                      {stepNum}. {title}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </div>

        <div>
          <h1 className="scroll-mt-24 text-2xl font-semibold tracking-tight text-[#0F2747]" id="register-form-heading" tabIndex={-1}>
            {stepTitles[currentStep - 1]}
          </h1>
          <p className="mt-1 text-sm leading-6 text-[#43545F]">
            {role === 'doctor' ? t('authFlow.doctorVerificationNotice') : t('auth.registerCopy')}
          </p>
          <p className="mt-1.5 text-xs text-[#5B6B76]">{t('authFlow.requiredLegend')}</p>
        </div>

        {apiError && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800" role="alert">
            {apiError}
          </div>
        )}

        <form className="mt-6 space-y-5" noValidate onSubmit={handleSubmit}>
          {role === 'patient' && currentStep === 1 && (
            <>
              {field('fullName', t('auth.fullName'), { autoComplete: 'name', maxLength: 120, placeholder: 'Asha Sharma' })}
              <PasswordField
                autoComplete="new-password"
                disabled={submitting}
                error={errors.password}
                hint={t('auth.passwordHint')}
                id="register-password"
                label={t('auth.password')}
                onBlur={() => blur('password')}
                onChange={event => update('password', event.target.value)}
                onToggle={() => setPasswordVisible(value => !value)}
                toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
                value={values.password}
                visible={passwordVisible}
              />
              <PasswordField
                autoComplete="new-password"
                disabled={submitting}
                error={errors.confirmPassword}
                id="register-confirmPassword"
                label={t('auth.confirmPassword')}
                onBlur={() => blur('confirmPassword')}
                onChange={event => update('confirmPassword', event.target.value)}
                onToggle={() => setConfirmPasswordVisible(value => !value)}
                toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
                value={values.confirmPassword}
                visible={confirmPasswordVisible}
              />
            </>
          )}

          {role === 'patient' && currentStep === 2 && (
            <>
              {field('email', t('auth.email'), { autoComplete: 'email', maxLength: 254, placeholder: 'you@example.com', type: 'email' })}
              <div className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4 text-xs leading-relaxed text-[#43545F]">
                <p className="font-semibold text-[#0F2747]">{t('authFlow.contactReadinessTitle')}</p>
                <p className="mt-1">{t('authFlow.contactReadinessCopy')}</p>
                <p className="mt-2 font-medium text-[#0F2747]">
                  {t('authFlow.mobileReadinessLabel')}: <span className="font-normal text-[#43545F]">{t('authFlow.mobileReadinessValue')}</span>
                </p>
              </div>
            </>
          )}

          {role === 'patient' && currentStep === 3 && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <DateOfBirthField
                  disabled={submitting}
                  error={errors.dateOfBirth}
                  id="register-dateOfBirth"
                  label={t('accountProfile.dateOfBirth')}
                  onBlur={() => {
                    const nextErrors = validate(patient, dobIncomplete)
                    setErrors(current => ({ ...current, dateOfBirth: nextErrors.dateOfBirth }))
                  }}
                  onChange={(nextValue, state) => {
                    const nextIncomplete = Boolean(state?.incomplete)
                    setDobIncomplete(nextIncomplete)
                    setPatient(current => ({ ...current, dateOfBirth: nextValue }))
                    setErrors(current => ({
                      ...current,
                      dateOfBirth: validateDateOfBirthValue(nextValue, { incomplete: nextIncomplete, t }),
                    }))
                    setApiError('')
                  }}
                  value={patient.dateOfBirth}
                />
                <FormField error={errors.gender} id="register-gender" label={t('accountProfile.gender')}>
                  <select
                    className={inputClassName}
                    disabled={submitting}
                    id="register-gender"
                    onChange={event => update('gender', event.target.value)}
                    value={patient.gender}
                  >
                    <option value="">{t('accountProfile.notSpecified')}</option>
                    {genders.map(option => (
                      <option key={option} value={option}>{genderLabel(option)}</option>
                    ))}
                  </select>
                </FormField>
              </div>
              <IndianLocationFields
                cityError={errors.city}
                cityLabel={t('accountProfile.city')}
                cityValue={patient.city}
                disabled={submitting}
                districtError={errors.district}
                districtLabel={t('accountProfile.district')}
                districtValue={patient.district}
                idPrefix="register"
                onChange={({ state, district, city }) => {
                  setPatient(current => ({ ...current, state, district, city }))
                  setApiError('')
                }}
                stateValue={patient.state}
              />
            </>
          )}

          {role === 'patient' && currentStep === 4 && (
            <>
              <p className="rounded-xl border border-[#2C7A68]/30 bg-[#E4EFE9] px-4 py-3 text-xs leading-relaxed text-[#174E43]">
                {t('authFlow.notRequiredNotice')}
              </p>
              <FormField error={errors.bloodGroup} id="register-bloodGroup" label={`${t('accountProfile.bloodGroup')} (${t('authFlow.optionalBadge')})`}>
                <select
                  className={inputClassName}
                  disabled={submitting}
                  id="register-bloodGroup"
                  onChange={event => update('bloodGroup', event.target.value)}
                  value={patient.bloodGroup}
                >
                  <option value="">{t('accountProfile.notSpecified')}</option>
                  {bloodGroups.map(group => (
                    <option key={group} value={group}>{group}</option>
                  ))}
                </select>
              </FormField>
              <FormField error={errors.allergies} id="register-allergies" label={`${t('accountProfile.allergies')} (${t('authFlow.optionalBadge')})`}>
                <textarea
                  className={`${inputClassName} min-h-24 py-2.5`}
                  disabled={submitting}
                  id="register-allergies"
                  maxLength={4000}
                  onChange={event => update('allergies', event.target.value)}
                  rows={3}
                  value={patient.allergies}
                />
              </FormField>
            </>
          )}

          {role === 'patient' && currentStep === 5 && (
            <div className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4 text-sm">
              <p className="text-xs leading-relaxed text-[#43545F]">{t('authFlow.reviewCopy')}</p>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('auth.fullName')}</dt>
                  <dd className="font-semibold text-[#0F2747]">{patient.fullName}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('auth.email')}</dt>
                  <dd className="break-all font-semibold text-[#0F2747]">{patient.email}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('auth.password')}</dt>
                  <dd className="text-[#43545F]">{t('authFlow.passwordHidden')}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.dateOfBirth')}</dt>
                  <dd className="text-[#0F2747]">{patient.dateOfBirth || t('authFlow.notProvided')}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.gender')}</dt>
                  <dd className="text-[#0F2747]">{genderLabel(patient.gender)}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.city')}</dt>
                  <dd className="text-[#0F2747]">{patient.city.trim() || t('authFlow.notProvided')}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.bloodGroup')}</dt>
                  <dd className="text-[#0F2747]">{patient.bloodGroup || t('authFlow.notProvided')}</dd>
                </div>
              </dl>
            </div>
          )}

          {role === 'doctor' && currentStep === 1 && (
            <>
              {field('fullName', t('auth.fullName'), { autoComplete: 'name', maxLength: 120, placeholder: 'Dr. Priya Sharma' })}
              <PasswordField
                autoComplete="new-password"
                disabled={submitting}
                error={errors.password}
                hint={t('auth.passwordHint')}
                id="register-password"
                label={t('auth.password')}
                onBlur={() => blur('password')}
                onChange={event => update('password', event.target.value)}
                onToggle={() => setPasswordVisible(value => !value)}
                toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
                value={values.password}
                visible={passwordVisible}
              />
              <PasswordField
                autoComplete="new-password"
                disabled={submitting}
                error={errors.confirmPassword}
                id="register-confirmPassword"
                label={t('auth.confirmPassword')}
                onBlur={() => blur('confirmPassword')}
                onChange={event => update('confirmPassword', event.target.value)}
                onToggle={() => setConfirmPasswordVisible(value => !value)}
                toggleLabels={{ show: t('auth.show'), hide: t('auth.hide') }}
                value={values.confirmPassword}
                visible={confirmPasswordVisible}
              />
            </>
          )}

          {role === 'doctor' && currentStep === 2 && (
            <>
              {field('email', t('auth.email'), { autoComplete: 'email', maxLength: 254, placeholder: 'doctor@example.com', type: 'email' })}
              <div className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4 text-xs leading-relaxed text-[#43545F]">
                <p className="font-semibold text-[#0F2747]">{t('authFlow.contactReadinessTitle')}</p>
                <p className="mt-1">{t('authFlow.contactReadinessCopy')}</p>
                <p className="mt-2 font-medium text-[#0F2747]">
                  {t('authFlow.mobileReadinessLabel')}: <span className="font-normal text-[#43545F]">{t('authFlow.mobileReadinessValue')}</span>
                </p>
              </div>
            </>
          )}

          {role === 'doctor' && currentStep === 3 && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {field('qualification', t('authFlow.doctorQualificationLabel'), { maxLength: 500, placeholder: 'MBBS, MD (General Medicine)' })}
                {field('experienceYears', t('authFlow.doctorExperienceLabel'), { max: 80, min: 0, placeholder: '8', type: 'number' })}
              </div>
              <fieldset
                className="doctor-specializations"
                id="register-specializationIds"
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget)) {
                    blur('specializationIds')
                  }
                }}
              >
                <legend className="mb-2 block text-sm font-semibold text-slate-800">{t('authFlow.doctorSpecializationsLabel')}</legend>
                <p className="mb-2 text-xs text-[#5B6B76]">{t('authFlow.doctorSpecializationsHint')}</p>
                {specializationError && <p className="form-field-error" role="alert"><span aria-hidden="true">!</span>{specializationError}</p>}
                <div className="doctor-specialization-grid">
                  {specializations.map(item => (
                    <label className="doctor-specialization-option" key={item.id}>
                      <input
                        checked={doctor.specializationIds.includes(item.id)}
                        disabled={submitting}
                        onChange={() => toggleSpecialization(item.id)}
                        type="checkbox"
                      />
                      <span>{specializationDisplayName(language, item.name)}</span>
                    </label>
                  ))}
                </div>
                {errors.specializationIds && (
                  <p className="form-field-error" id="register-specializationIds-error" role="alert">
                    <span aria-hidden="true">!</span>{errors.specializationIds}
                  </p>
                )}
              </fieldset>
            </>
          )}

          {role === 'doctor' && currentStep === 4 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {field('registrationNumber', t('authFlow.doctorRegNumberLabel'), { maxLength: 80, placeholder: 'MH-2026-1042' })}
              {field('issuingAuthority', t('authFlow.doctorAuthorityLabel'), { maxLength: 160, placeholder: 'Maharashtra Medical Council' })}
            </div>
          )}

          {role === 'doctor' && currentStep === 5 && (
            <div className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-5 text-sm leading-relaxed text-[#43545F]">
              <h2 className="text-base font-semibold text-[#0F2747]">{t('authFlow.supportingDocsTitle')}</h2>
              <p className="mt-2 text-xs leading-relaxed">{t('authFlow.supportingDocsCopy')}</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-xs">
                {flowMessages.supportingDocsItems.map(item => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {role === 'doctor' && currentStep === 6 && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                {field('clinicName', t('accountProfile.clinicName'), { maxLength: 160, required: false })}
                {field('defaultFee', t('accountProfile.defaultFee'), { max: 100000, min: 0, placeholder: '600', required: false, type: 'number' })}
              </div>
              <IndianLocationFields
                cityError={errors.clinicCity}
                cityLabel={t('accountProfile.clinicCity')}
                cityValue={doctor.clinicCity}
                disabled={submitting}
                districtError={errors.clinicDistrict}
                districtLabel={t('accountProfile.clinicDistrict')}
                districtValue={doctor.clinicDistrict}
                idPrefix="register-clinic"
                onChange={({ state, district, city }) => {
                  setDoctor(current => ({ ...current, clinicState: state, clinicDistrict: district, clinicCity: city }))
                  setApiError('')
                }}
                stateValue={doctor.clinicState}
              />
              <FormField error={errors.bio} id="register-bio" label={t('accountProfile.bio')}>
                <textarea
                  aria-describedby={errors.bio ? 'register-bio-error' : undefined}
                  aria-invalid={Boolean(errors.bio)}
                  className={`${inputClassName} min-h-28 py-2.5`}
                  disabled={submitting}
                  id="register-bio"
                  maxLength={4000}
                  onChange={event => update('bio', event.target.value)}
                  rows={4}
                  value={doctor.bio}
                />
              </FormField>
            </>
          )}

          {role === 'doctor' && currentStep === 7 && (
            <div className="rounded-xl border border-[#D9D1C5] bg-[#F8F6F1] p-4 text-sm">
              <p className="text-xs leading-relaxed text-[#43545F]">{t('authFlow.doctorReviewCopy')}</p>
              <dl className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('auth.fullName')}</dt>
                  <dd className="font-semibold text-[#0F2747]">{doctor.fullName}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('auth.email')}</dt>
                  <dd className="break-all font-semibold text-[#0F2747]">{doctor.email}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('authFlow.doctorQualificationLabel')}</dt>
                  <dd className="text-[#0F2747]">{doctor.qualification}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('authFlow.doctorExperienceLabel')}</dt>
                  <dd className="text-[#0F2747]">{doctor.experienceYears}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('authFlow.doctorRegNumberLabel')}</dt>
                  <dd className="text-[#0F2747]">{doctor.registrationNumber}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('authFlow.doctorAuthorityLabel')}</dt>
                  <dd className="text-[#0F2747]">{doctor.issuingAuthority}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('authFlow.doctorSpecializationsLabel')}</dt>
                  <dd className="text-[#0F2747]">
                    {specializations
                      .filter(item => doctor.specializationIds.includes(item.id))
                      .map(item => specializationDisplayName(language, item.name))
                      .join(', ') || t('authFlow.notProvided')}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.clinicName')}</dt>
                  <dd className="text-[#0F2747]">{doctor.clinicName.trim() || t('authFlow.notProvided')}</dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-[#5B6B76]">{t('accountProfile.defaultFee')}</dt>
                  <dd className="text-[#0F2747]">{doctor.defaultFee !== '' ? `₹${doctor.defaultFee}` : t('authFlow.notProvided')}</dd>
                </div>
              </dl>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {currentStep > 1 ? (
              <button
                className="inline-flex min-h-11 items-center justify-center rounded-lg border border-[#CFC7B9] bg-white px-5 text-sm font-semibold text-[#0F2747] transition-colors hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                disabled={submitting}
                onClick={goToPreviousStep}
                type="button"
              >
                {t('authFlow.back')}
              </button>
            ) : <span />}

            {currentStep < totalSteps ? (
              <button
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#0F2747] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
                disabled={submitting}
                key="next-step"
                onClick={goToNextStep}
                type="button"
              >
                {t('authFlow.next')} →
              </button>
            ) : (
              <button
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#2C7A68] px-6 text-sm font-semibold text-white transition-colors hover:bg-[#226152] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F2747] disabled:opacity-60"
                disabled={submitting}
                key="submit-step"
                type="submit"
              >
                {submitting
                  ? t('auth.creating')
                  : role === 'doctor'
                    ? t('authFlow.doctorSubmit')
                    : t('auth.create')}
              </button>
            )}
          </div>
        </form>

        <div className="mt-5 border-t border-[#EAE5DA] pt-4 text-sm text-[#43545F]">
          {currentStep === 1 && googleConfig.enabled && (
            <div className="mb-5 space-y-3">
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
                text="signup_with"
              />
            </div>
          )}
          <p>
            {t('auth.already')}{' '}
            <Link className="font-semibold text-[#2C7A68] hover:underline" to={loginUrl}>{t('auth.signIn')}</Link>
          </p>
        </div>
      </section>
    </AuthPageFrame>
  )
}
