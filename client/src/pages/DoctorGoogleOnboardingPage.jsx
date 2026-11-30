import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AuthPageFrame } from '../components/AuthPageFrame.jsx'
import { FormField, inputClassName } from '../components/FormField.jsx'
import { IndianLocationFields } from '../components/IndianLocationFields.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { specializationDisplayName } from '../i18n/messages.js'
import { completeDoctorGoogleOnboarding, listSpecializations } from '../lib/api.js'

const mobileRegex = /^(?:\+91[\s-]?)?[6-9]\d{9}$/

function validateDoctorOnboarding(values, t) {
  const errors = {}
  if (!values.fullName.trim() || values.fullName.trim().length < 2) {
    errors.fullName = t('auth.enterName')
  }
  const normalizedMobile = values.mobileNumber.replace(/[\s-]/g, '')
  if (!normalizedMobile || !mobileRegex.test(normalizedMobile)) {
    errors.mobileNumber = t('doctorGoogleOnboarding.invalidMobile')
  }
  if (!values.qualification.trim() || values.qualification.trim().length < 2) {
    errors.qualification = t('doctorGoogleOnboarding.enterQualification')
  }
  const exp = Number(values.experienceYears)
  if (values.experienceYears === '' || !Number.isInteger(exp) || exp < 0 || exp > 80) {
    errors.experienceYears = t('doctorGoogleOnboarding.enterExperience')
  }
  if (!Array.isArray(values.specializationIds) || values.specializationIds.length === 0) {
    errors.specializationIds = t('doctorGoogleOnboarding.selectSpecialization')
  }
  if (values.clinicState && !values.clinicDistrict.trim()) {
    errors.clinicDistrict = t('accountProfile.districtRequired')
  }
  if (values.defaultFee.trim() !== '') {
    const fee = Number(values.defaultFee)
    if (!Number.isFinite(fee) || fee < 0 || fee > 100000) {
      errors.defaultFee = t('accountProfile.invalidFee')
    }
  }
  return errors
}

export function DoctorGoogleOnboardingPage() {
  const { language, t } = useLanguage()
  const { currentUser, refresh } = useAuth()
  const navigate = useNavigate()
  const [specializations, setSpecializations] = useState([])
  const [specLoading, setSpecLoading] = useState(true)
  const [specError, setSpecError] = useState('')
  const [specReload, setSpecReload] = useState(0)
  const [values, setValues] = useState(() => ({
    fullName: currentUser?.fullName ?? '',
    mobileNumber: '',
    qualification: '',
    experienceYears: '0',
    specializationIds: [],
    bio: '',
    clinicName: '',
    clinicState: '',
    clinicDistrict: '',
    clinicCity: '',
    defaultFee: '',
  }))
  const [errors, setErrors] = useState({})
  const [apiError, setApiError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    listSpecializations(controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setSpecializations(data?.items ?? [])
          setSpecError('')
        }
      })
      .catch(error => {
        if (error.name !== 'AbortError') {
          setSpecError(t('authFlow.specializationsLoadError'))
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setSpecLoading(false)
      })
    return () => controller.abort()
  }, [specReload, t])

  function update(field, value) {
    setValues(current => ({ ...current, [field]: value }))
    setErrors(current => ({ ...current, [field]: undefined }))
    setApiError('')
  }

  function toggleSpecialization(id) {
    setValues(current => {
      const exists = current.specializationIds.includes(id)
      return {
        ...current,
        specializationIds: exists
          ? current.specializationIds.filter(item => item !== id)
          : [...current.specializationIds, id],
      }
    })
    setErrors(current => ({ ...current, specializationIds: undefined }))
    setApiError('')
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    const nextErrors = validateDoctorOnboarding(values, t)
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setSubmitting(true)
    setApiError('')
    try {
      await completeDoctorGoogleOnboarding({
        fullName: values.fullName.trim(),
        mobileNumber: values.mobileNumber.trim(),
        qualification: values.qualification.trim(),
        experienceYears: Number(values.experienceYears),
        specializationIds: values.specializationIds,
        ...(values.bio.trim() ? { bio: values.bio.trim() } : {}),
        ...(values.clinicName.trim() ? { clinicName: values.clinicName.trim() } : {}),
        ...(values.clinicState ? { clinicState: values.clinicState } : {}),
        ...(values.clinicDistrict.trim() ? { clinicDistrict: values.clinicDistrict.trim() } : {}),
        ...(values.clinicCity.trim() ? { clinicCity: values.clinicCity.trim() } : {}),
        ...(values.defaultFee.trim() !== '' ? { defaultFee: Number(values.defaultFee) } : {}),
      })
      await refresh?.()
      navigate('/doctor/verification', { replace: true })
    } catch (error) {
      if (error.code === 'MOBILE_IN_USE') {
        setErrors(current => ({ ...current, mobileNumber: t('auth.mobileUsed') }))
      } else {
        setApiError(error.message || t('doctorGoogleOnboarding.submitError'))
      }
    } finally {
      setSubmitting(false)
    }
  }

  const sidebar = {
    eyebrow: t('doctorGoogleOnboarding.eyebrow'),
    title: t('doctorGoogleOnboarding.sidebarTitle'),
    copy: t('doctorGoogleOnboarding.sidebarCopy'),
    items: [
      t('doctorGoogleOnboarding.sidebarItem1'),
      t('doctorGoogleOnboarding.sidebarItem2'),
      t('doctorGoogleOnboarding.sidebarItem3'),
    ],
  }

  return (
    <AuthPageFrame sidebar={sidebar} variant="professional">
      <section
        aria-labelledby="doctor-onboarding-heading"
        className="rounded-2xl border border-[#D9D1C5] bg-white p-5 shadow-[0_14px_35px_-28px_rgba(15,39,71,0.35)] sm:p-7"
      >
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">
          {t('doctorGoogleOnboarding.eyebrow')}
        </p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#0F2747]" id="doctor-onboarding-heading">
          {t('doctorGoogleOnboarding.title')}
        </h1>
        <p className="mt-1 text-sm leading-6 text-[#43545F]">
          {t('doctorGoogleOnboarding.copy')}
        </p>

        <div className="mt-4 rounded-xl border border-[#B8D8C9] bg-[#E4EFE9]/55 px-4 py-3 text-xs leading-5 text-[#174E43]">
          {t('doctorGoogleOnboarding.nextStepNotice')}
        </div>

        {apiError && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            {apiError}
          </div>
        )}

        <form className="mt-5 space-y-4" noValidate onSubmit={handleSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField error={errors.fullName} id="doc-onboard-name" label={t('auth.fullName')} required>
              <input
                autoComplete="name"
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-name"
                maxLength={120}
                onChange={e => update('fullName', e.target.value)}
                required
                type="text"
                value={values.fullName}
              />
            </FormField>

            <FormField error={errors.mobileNumber} id="doc-onboard-mobile" label={t('doctorGoogleOnboarding.mobileLabel')} required>
              <input
                aria-describedby={errors.mobileNumber ? 'doc-onboard-mobile-error' : undefined}
                aria-invalid={Boolean(errors.mobileNumber)}
                autoComplete="tel"
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-mobile"
                inputMode="tel"
                maxLength={15}
                onChange={e => update('mobileNumber', e.target.value)}
                placeholder="9876543210"
                required
                type="tel"
                value={values.mobileNumber}
              />
            </FormField>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField error={errors.qualification} id="doc-onboard-qualification" label={t('doctorGoogleOnboarding.qualificationLabel')} required>
              <input
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-qualification"
                maxLength={500}
                onChange={e => update('qualification', e.target.value)}
                placeholder="MBBS, MD (General Medicine)"
                required
                type="text"
                value={values.qualification}
              />
            </FormField>

            <FormField error={errors.experienceYears} id="doc-onboard-experience" label={t('doctorGoogleOnboarding.experienceLabel')} required>
              <input
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-experience"
                max={80}
                min={0}
                onChange={e => update('experienceYears', e.target.value)}
                required
                type="number"
                value={values.experienceYears}
              />
            </FormField>
          </div>

          <fieldset className="doctor-specializations" id="doc-onboard-specializationIds">
            <legend className="mb-1 block text-sm font-medium text-[#0F2747]">
              {t('doctorGoogleOnboarding.specializationsLabel')} <span className="text-red-700">*</span>
            </legend>
            {specLoading && (
              <p className="text-xs text-[#5B6B76]" role="status">
                {t('doctorGoogleOnboarding.loadingSpecializations')}
              </p>
            )}
            {specError && (
              <div className="mt-1 flex flex-wrap items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800" role="alert">
                <span>{specError}</span>
                <button
                  className="font-semibold underline"
                  onClick={() => {
                    setSpecLoading(true)
                    setSpecReload(v => v + 1)
                  }}
                  type="button"
                >
                  {t('common.tryAgain')}
                </button>
              </div>
            )}
            {!specLoading && !specError && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {specializations.map(spec => {
                  const checked = values.specializationIds.includes(spec.id)
                  return (
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors ${checked ? 'border-[#2C7A68] bg-[#E4EFE9]/60 text-[#0F2747]' : 'border-[#D9D1C5] bg-white text-[#43545F]'}`}
                      key={spec.id}
                    >
                      <input
                        checked={checked}
                        disabled={submitting}
                        onChange={() => toggleSpecialization(spec.id)}
                        type="checkbox"
                      />
                      <span>{specializationDisplayName(language, spec.name)}</span>
                    </label>
                  )
                })}
              </div>
            )}
            {errors.specializationIds && (
              <p className="mt-1 text-xs font-medium text-red-700" role="alert">{errors.specializationIds}</p>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField id="doc-onboard-clinic" label={t('doctorGoogleOnboarding.clinicNameLabel')}>
              <input
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-clinic"
                maxLength={160}
                onChange={e => update('clinicName', e.target.value)}
                type="text"
                value={values.clinicName}
              />
            </FormField>

            <FormField error={errors.defaultFee} id="doc-onboard-fee" label={t('doctorGoogleOnboarding.feeLabel')}>
              <input
                className={inputClassName}
                disabled={submitting}
                id="doc-onboard-fee"
                max={100000}
                min={0}
                onChange={e => update('defaultFee', e.target.value)}
                placeholder="500"
                type="number"
                value={values.defaultFee}
              />
            </FormField>
          </div>

          <IndianLocationFields
            cityError={errors.clinicCity}
            cityLabel={t('accountProfile.clinicCity')}
            cityValue={values.clinicCity}
            disabled={submitting}
            districtError={errors.clinicDistrict}
            districtLabel={t('accountProfile.clinicDistrict')}
            districtValue={values.clinicDistrict}
            idPrefix="doc-onboard-clinic"
            onChange={({ state, district, city }) => {
              setValues(current => ({
                ...current,
                clinicState: state,
                clinicDistrict: district,
                clinicCity: city,
              }))
              setErrors(current => ({ ...current, clinicDistrict: undefined, clinicCity: undefined }))
              setApiError('')
            }}
            stateValue={values.clinicState}
          />

          <FormField id="doc-onboard-bio" label={t('doctorGoogleOnboarding.bioLabel')}>
            <textarea
              className={`${inputClassName} min-h-20 py-2`}
              disabled={submitting}
              id="doc-onboard-bio"
              maxLength={4000}
              onChange={e => update('bio', e.target.value)}
              rows={3}
              value={values.bio}
            />
          </FormField>

          <button
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-[#0F2747] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#173960] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] disabled:opacity-60"
            disabled={submitting}
            type="submit"
          >
            {submitting ? t('doctorGoogleOnboarding.submitting') : t('doctorGoogleOnboarding.submit')}
          </button>
        </form>
      </section>
    </AuthPageFrame>
  )
}
