import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { getMyDoctorProfile, updateMyDoctorProfile } from '../lib/api.js'
import { specializationDisplayName } from '../i18n/messages.js'

function toFormValues(profile) {
  return {
    bio: profile.bio ?? '',
    clinicName: profile.clinicName ?? '',
    clinicCity: profile.clinicCity ?? '',
    clinicDistrict: profile.clinicDistrict ?? '',
    defaultFee: profile.defaultFee === null || profile.defaultFee === undefined ? '' : String(profile.defaultFee),
  }
}

function formatDate(value, locale) {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  }).format(new Date(value))
}

function statusLabelKey(status) {
  if (status === 'approved') return 'profile.statusApproved'
  if (status === 'pending') return 'profile.statusPending'
  if (status === 'rejected') return 'profile.statusRejected'
  return 'profile.statusMissing'
}

export function DoctorAccountProfilePage() {
  const { language, locale, t } = useLanguage()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, profile: null, error: null })
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState({ type: '', message: '' })

  const requestKey = String(requestVersion)
  const retry = useCallback(() => setRequestVersion(value => value + 1), [])

  useEffect(() => {
    const controller = new AbortController()
    const currentKey = requestKey
    getMyDoctorProfile(controller.signal)
      .then(({ profile }) => {
        setState({ key: currentKey, profile, error: null })
        setForm(toFormValues(profile))
      })
      .catch(error => {
        if (error.name !== 'AbortError') setState({ key: currentKey, profile: null, error })
      })
    return () => controller.abort()
  }, [requestKey])

  const loading = state.key !== requestKey
  const profile = state.profile

  async function handleSubmit(event) {
    event.preventDefault()
    if (!form || saving) return

    let parsedFee = null
    if (form.defaultFee.trim() !== '') {
      const numeric = Number(form.defaultFee)
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100000) {
        setFeedback({ type: 'error', message: t('profile.invalidFee') })
        return
      }
      parsedFee = numeric
    }

    setSaving(true)
    setFeedback({ type: '', message: '' })
    try {
      const { profile: updated } = await updateMyDoctorProfile({
        bio: form.bio.trim() || null,
        clinicName: form.clinicName.trim() || null,
        clinicCity: form.clinicCity.trim() || null,
        clinicDistrict: form.clinicDistrict.trim() || null,
        defaultFee: parsedFee,
      })
      setState({ key: requestKey, profile: updated, error: null })
      setForm(toFormValues(updated))
      setFeedback({ type: 'success', message: t('profile.saved') })
    } catch (error) {
      setFeedback({ type: 'error', message: error.message || t('profile.saveError') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F6F1] text-[#0F2747]">
      <PublicHeader editorial />
      <main className="mx-auto max-w-5xl px-5 py-10 sm:px-8">
        <header className="mb-8 border-b border-[#D9D1C5] pb-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('profile.doctorEyebrow')}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#0F2747]">{t('profile.doctorTitle')}</h1>
          <p className="mt-2 max-w-2xl text-sm text-[#43545F]">{t('profile.doctorCopy')}</p>
        </header>

        {loading && (
          <div aria-label={t('profile.loading')} className="space-y-4 animate-pulse">
            <div className="h-36 rounded-2xl bg-[#EAE5DA]" />
            <div className="h-80 rounded-2xl bg-[#EAE5DA]" />
          </div>
        )}

        {!loading && state.error && (
          <section className="rounded-2xl border border-[#D9D1C5] bg-white p-6">
            <h2 className="text-lg font-semibold">{t('profile.loadError')}</h2>
            <p className="mt-2 text-sm text-[#43545F]">{state.error.message}</p>
            <button className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-[#0F2747] px-4 text-sm font-semibold text-white hover:bg-[#173960]" onClick={retry} type="button">
              {t('common.tryAgain')}
            </button>
          </section>
        )}

        {!loading && profile && form && (
          <div className="grid gap-6 lg:grid-cols-[1fr_2fr]">
            <div className="space-y-6">
              <section className="rounded-2xl border border-[#D9D1C5] bg-white p-6">
                <h2 className="text-base font-semibold text-[#0F2747]">{t('profile.accountSection')}</h2>
                <p className="mt-1 text-xs text-[#43545F]">{t('profile.accountNote')}</p>
                <dl className="mt-4 space-y-3 text-sm">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.email')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{profile.email}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.role')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{t('profile.roleDoctor')}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.memberSince')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{formatDate(profile.createdAt, locale)}</dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-2xl border border-[#D9D1C5] bg-[#F3EFE6] p-6">
                <h2 className="text-base font-semibold text-[#0F2747]">{t('profile.credentialsSection')}</h2>
                <p className="mt-1 text-xs text-[#43545F]">{t('profile.credentialsNote')}</p>
                <dl className="mt-4 space-y-3 text-sm">
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.fullName')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{profile.fullName}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.verificationStatus')}</dt>
                    <dd className="mt-0.5 font-semibold text-[#174E43]">{t(statusLabelKey(profile.verification.status))}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.qualification')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{profile.qualification}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.experienceYears')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{t('profile.yearsCount', { count: profile.experienceYears })}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.specializations')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">
                      {profile.specializations.map(item => specializationDisplayName(language, item.name)).join(' · ')}
                    </dd>
                  </div>
                  {profile.verification.registrationNumber && (
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.registrationNumber')}</dt>
                      <dd className="mt-0.5 font-medium text-[#0F2747]">{profile.verification.registrationNumber}</dd>
                    </div>
                  )}
                  {profile.verification.issuingAuthority && (
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.issuingAuthority')}</dt>
                      <dd className="mt-0.5 font-medium text-[#0F2747]">{profile.verification.issuingAuthority}</dd>
                    </div>
                  )}
                </dl>
                <Link className="mt-4 inline-flex text-sm font-semibold text-[#2C7A68] hover:underline" to="/doctor/verification">
                  {t('profile.manageVerification')}
                </Link>
              </section>
            </div>

            <form className="rounded-2xl border border-[#D9D1C5] bg-white p-6" noValidate onSubmit={handleSubmit}>
              <h2 className="text-lg font-semibold text-[#0F2747]">{t('profile.practiceSection')}</h2>
              <p className="mt-1 text-sm text-[#43545F]">{t('profile.practiceNote')}</p>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.clinicName')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="doctor-profile-clinicName"
                    maxLength={160}
                    onChange={event => setForm(current => ({ ...current, clinicName: event.target.value }))}
                    type="text"
                    value={form.clinicName}
                  />
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.clinicCity')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="doctor-profile-clinicCity"
                    maxLength={100}
                    onChange={event => setForm(current => ({ ...current, clinicCity: event.target.value }))}
                    type="text"
                    value={form.clinicCity}
                  />
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.clinicDistrict')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="doctor-profile-clinicDistrict"
                    maxLength={100}
                    onChange={event => setForm(current => ({ ...current, clinicDistrict: event.target.value }))}
                    type="text"
                    value={form.clinicDistrict}
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.defaultFee')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="doctor-profile-defaultFee"
                    max={100000}
                    min={0}
                    onChange={event => setForm(current => ({ ...current, defaultFee: event.target.value }))}
                    step="1"
                    type="number"
                    value={form.defaultFee}
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.bio')}</span>
                  <textarea
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="doctor-profile-bio"
                    maxLength={4000}
                    onChange={event => setForm(current => ({ ...current, bio: event.target.value }))}
                    rows={4}
                    value={form.bio}
                  />
                </label>
              </div>

              {feedback.message && (
                <p
                  className={`mt-4 rounded-lg px-3 py-2 text-sm font-medium ${feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
                  role={feedback.type === 'error' ? 'alert' : 'status'}
                >
                  {feedback.message}
                </p>
              )}

              <div className="mt-6 flex justify-end">
                <button
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                  disabled={saving}
                  type="submit"
                >
                  {saving ? t('profile.saving') : t('profile.save')}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
      <PublicFooter />
    </div>
  )
}
