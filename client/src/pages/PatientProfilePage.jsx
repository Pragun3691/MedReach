import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { getMyPatientProfile, updateMyPatientProfile } from '../lib/api.js'

const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']

function toFormValues(profile) {
  return {
    fullName: profile.fullName ?? '',
    dateOfBirth: profile.dateOfBirth ?? '',
    gender: profile.gender ?? '',
    city: profile.city ?? '',
    district: profile.district ?? '',
    bloodGroup: profile.bloodGroup ?? '',
    allergies: profile.allergies ?? '',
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

export function PatientProfilePage() {
  const { locale, t } = useLanguage()
  const { refresh } = useAuth()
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
    getMyPatientProfile(controller.signal)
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

    const trimmedName = form.fullName.trim()
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setFeedback({ type: 'error', message: t('profile.invalidName') })
      return
    }

    const today = new Date().toISOString().slice(0, 10)
    if (form.dateOfBirth && (form.dateOfBirth < '1900-01-01' || form.dateOfBirth > today)) {
      setFeedback({ type: 'error', message: t('profile.invalidDob') })
      return
    }

    setSaving(true)
    setFeedback({ type: '', message: '' })
    try {
      const payload = {
        fullName: trimmedName,
        dateOfBirth: form.dateOfBirth || null,
        gender: form.gender || null,
        city: form.city.trim() || null,
        district: form.district.trim() || null,
        bloodGroup: form.bloodGroup || null,
        allergies: form.allergies.trim() || null,
      }
      const { profile: updated } = await updateMyPatientProfile(payload)
      setState({ key: requestKey, profile: updated, error: null })
      setForm(toFormValues(updated))
      setFeedback({ type: 'success', message: t('profile.saved') })
      await refresh()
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
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('profile.patientEyebrow')}</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-[#0F2747]">{t('profile.patientTitle')}</h1>
          <p className="mt-2 max-w-2xl text-sm text-[#43545F]">{t('profile.patientCopy')}</p>
        </header>

        {loading && (
          <div aria-label={t('profile.loading')} className="space-y-4 animate-pulse">
            <div className="h-32 rounded-2xl bg-[#EAE5DA]" />
            <div className="h-72 rounded-2xl bg-[#EAE5DA]" />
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
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{t('profile.rolePatient')}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.memberSince')}</dt>
                    <dd className="mt-0.5 font-medium text-[#0F2747]">{formatDate(profile.createdAt, locale)}</dd>
                  </div>
                </dl>
              </section>

              <section className="rounded-2xl border border-[#D9D1C5] bg-[#F3EFE6] p-6">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold text-[#0F2747]">{t('profile.documentsSection')}</h2>
                  <span className="rounded-full bg-[#E4EFE9] px-2.5 py-0.5 text-xs font-semibold text-[#174E43]">{t('profile.documentsBadge')}</span>
                </div>
                <p className="mt-2 text-sm text-[#43545F]">{t('profile.documentsCopy')}</p>
              </section>

              <section className="rounded-2xl border border-[#D9D1C5] bg-white p-6">
                <h2 className="text-base font-semibold text-[#0F2747]">{t('profile.historySection')}</h2>
                <p className="mt-1 text-sm text-[#43545F]">{t('profile.historyCopy')}</p>
                <Link className="mt-3 inline-flex text-sm font-semibold text-[#2C7A68] hover:underline" to="/appointments">
                  {t('profile.historyLink')}
                </Link>
              </section>
            </div>

            <form className="rounded-2xl border border-[#D9D1C5] bg-white p-6" noValidate onSubmit={handleSubmit}>
              <h2 className="text-lg font-semibold text-[#0F2747]">{t('profile.personalSection')}</h2>
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.fullName')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-fullName"
                    maxLength={120}
                    onChange={event => setForm(current => ({ ...current, fullName: event.target.value }))}
                    required
                    type="text"
                    value={form.fullName}
                  />
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.dateOfBirth')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-dob"
                    onChange={event => setForm(current => ({ ...current, dateOfBirth: event.target.value }))}
                    type="date"
                    value={form.dateOfBirth}
                  />
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.gender')}</span>
                  <select
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-gender"
                    onChange={event => setForm(current => ({ ...current, gender: event.target.value }))}
                    value={form.gender}
                  >
                    <option value="">{t('profile.notSpecified')}</option>
                    <option value="male">{t('profile.genderMale')}</option>
                    <option value="female">{t('profile.genderFemale')}</option>
                    <option value="non-binary">{t('profile.genderNonBinary')}</option>
                    <option value="other">{t('profile.genderOther')}</option>
                    <option value="prefer_not_to_say">{t('profile.genderPreferNot')}</option>
                  </select>
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.city')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-city"
                    maxLength={100}
                    onChange={event => setForm(current => ({ ...current, city: event.target.value }))}
                    type="text"
                    value={form.city}
                  />
                </label>

                <label className="block">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.district')}</span>
                  <input
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-district"
                    maxLength={100}
                    onChange={event => setForm(current => ({ ...current, district: event.target.value }))}
                    type="text"
                    value={form.district}
                  />
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.bloodGroup')}</span>
                  <select
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-bloodGroup"
                    onChange={event => setForm(current => ({ ...current, bloodGroup: event.target.value }))}
                    value={form.bloodGroup}
                  >
                    <option value="">{t('profile.notSpecified')}</option>
                    {bloodGroups.map(group => <option key={group} value={group}>{group}</option>)}
                  </select>
                </label>

                <label className="block sm:col-span-2">
                  <span className="text-sm font-medium text-[#0F2747]">{t('profile.allergies')}</span>
                  <textarea
                    className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                    id="patient-profile-allergies"
                    maxLength={4000}
                    onChange={event => setForm(current => ({ ...current, allergies: event.target.value }))}
                    rows={3}
                    value={form.allergies}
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
