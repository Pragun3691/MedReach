import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PatientDocumentsSection } from '../components/PatientDocumentsSection.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { getMyPatientProfile, updateMyPatientProfile } from '../lib/api.js'

const bloodGroups = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']

function getInitials(fullName = '') {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'P'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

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

function genderLabel(gender, t) {
  if (gender === 'male') return t('profile.genderMale')
  if (gender === 'female') return t('profile.genderFemale')
  if (gender === 'non-binary') return t('profile.genderNonBinary')
  if (gender === 'other') return t('profile.genderOther')
  if (gender === 'prefer_not_to_say') return t('profile.genderPreferNot')
  return t('profile.notSpecified')
}

export function PatientProfilePage() {
  const { locale, t } = useLanguage()
  const { refresh } = useAuth()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, profile: null, error: null })
  const [form, setForm] = useState(null)
  const [editingSection, setEditingSection] = useState(null)
  const [activeSection, setActiveSection] = useState('personal')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)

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

  function startEditing(section) {
    if (!profile) return
    setForm(toFormValues(profile))
    setFeedback(null)
    setEditingSection(section)
  }

  function cancelEditing() {
    if (profile) setForm(toFormValues(profile))
    setFeedback(null)
    setEditingSection(null)
  }

  async function handleSave(event) {
    event.preventDefault()
    if (!form || saving) return

    const trimmedName = form.fullName.trim()
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setFeedback({ type: 'error', key: 'profile.invalidName' })
      return
    }

    const today = new Date().toISOString().slice(0, 10)
    if (form.dateOfBirth && (form.dateOfBirth < '1900-01-01' || form.dateOfBirth > today)) {
      setFeedback({ type: 'error', key: 'profile.invalidDob' })
      return
    }

    setSaving(true)
    setFeedback(null)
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
      setEditingSection(null)
      setFeedback({ type: 'success', key: 'profile.saved' })
      await refresh()
    } catch (error) {
      setFeedback({
        type: 'error',
        ...(error.message ? { rawMessage: error.message } : { key: 'profile.saveError' }),
      })
    } finally {
      setSaving(false)
    }
  }

  function jumpToSection(id) {
    setActiveSection(id)
    document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const navItems = [
    { id: 'personal', label: t('profile.personalSection') },
    { id: 'health', label: t('profile.healthSection') },
    { id: 'documents', label: t('profile.documentsSection') },
    { id: 'history', label: t('profile.historySection') },
    { id: 'account', label: t('profile.accountSection') },
  ]

  const feedbackMessage = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''

  return (
    <div className="min-h-screen bg-[#F8F6F1] text-[#0F2747]">
      <PublicHeader editorial />
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 lg:py-10">
        {loading && (
          <div aria-label={t('profile.loading')} className="space-y-4 animate-pulse">
            <div className="h-28 rounded-2xl bg-[#EAE5DA]" />
            <div className="h-72 rounded-2xl bg-[#EAE5DA]" />
          </div>
        )}

        {!loading && state.error && (
          <section className="rounded-2xl border border-[#D9D1C5] bg-white p-6">
            <h1 className="text-lg font-semibold">{t('profile.loadError')}</h1>
            <p className="mt-2 text-sm text-[#43545F]">{state.error.message}</p>
            <button className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-[#0F2747] px-4 text-sm font-semibold text-white hover:bg-[#173960]" onClick={retry} type="button">
              {t('common.tryAgain')}
            </button>
          </section>
        )}

        {!loading && profile && form && (
          <>
            <header className="mb-6 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-4">
                  <div
                    aria-hidden="true"
                    className="grid size-14 shrink-0 place-items-center rounded-2xl bg-[#0F2747] text-lg font-semibold tracking-wide text-white"
                  >
                    {getInitials(profile.fullName)}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('profile.patientEyebrow')}</p>
                    <h1 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-[#0F2747] sm:text-3xl">{profile.fullName}</h1>
                    <p className="mt-1 truncate text-sm text-[#43545F]">{profile.email}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-[#E4EFE9] px-3 py-1 font-semibold text-[#174E43]">{t('profile.rolePatient')}</span>
                  <span className="rounded-full border border-[#D9D1C5] bg-[#F8F6F1] px-3 py-1 text-[#43545F]">
                    {t('profile.memberSince')}: {formatDate(profile.createdAt, locale)}
                  </span>
                </div>
              </div>
            </header>

            <nav aria-label={t('profile.navLabel')} className="mb-6 flex gap-2 overflow-x-auto pb-1 lg:hidden">
              {navItems.map(item => (
                <button
                  aria-current={activeSection === item.id ? 'true' : undefined}
                  className={`min-h-10 shrink-0 rounded-full border px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${activeSection === item.id ? 'border-[#0F2747] bg-[#0F2747] text-white' : 'border-[#D9D1C5] bg-white text-[#43545F] hover:text-[#0F2747]'}`}
                  key={item.id}
                  onClick={() => jumpToSection(item.id)}
                  type="button"
                >
                  {item.label}
                </button>
              ))}
            </nav>

            <div className="grid gap-6 lg:grid-cols-[240px_1fr] lg:items-start">
              <aside className="hidden lg:sticky lg:top-24 lg:block">
                <nav aria-label={t('profile.navLabel')} className="rounded-2xl border border-[#D9D1C5] bg-white p-2.5">
                  <ul className="space-y-1">
                    {navItems.map(item => (
                      <li key={item.id}>
                        <button
                          aria-current={activeSection === item.id ? 'true' : undefined}
                          className={`flex min-h-10 w-full items-center rounded-xl px-3.5 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${activeSection === item.id ? 'bg-[#E4EFE9] font-semibold text-[#174E43]' : 'text-[#43545F] hover:bg-[#F8F6F1] hover:text-[#0F2747]'}`}
                          onClick={() => jumpToSection(item.id)}
                          type="button"
                        >
                          {item.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                </nav>
              </aside>

              <div className="space-y-6">
                {feedbackMessage && (
                  <p
                    className={`rounded-xl px-4 py-3 text-sm font-medium ${feedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
                    role={feedback.type === 'error' ? 'alert' : 'status'}
                  >
                    {feedbackMessage}
                  </p>
                )}

                <section aria-labelledby="section-personal-heading" className="rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-personal">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold text-[#0F2747]" id="section-personal-heading">
                      {t('profile.personalSection')}
                    </h2>
                    {editingSection !== 'personal' && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={() => startEditing('personal')}
                        type="button"
                      >
                        {t('profile.edit')}
                      </button>
                    )}
                  </div>

                  {editingSection === 'personal' ? (
                    <form className="mt-5" noValidate onSubmit={handleSave}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.fullName')}</span>
                          <input
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-dob"
                            onChange={event => setForm(current => ({ ...current, dateOfBirth: event.target.value }))}
                            type="date"
                            value={form.dateOfBirth}
                          />
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.gender')}</span>
                          <select
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-district"
                            maxLength={100}
                            onChange={event => setForm(current => ({ ...current, district: event.target.value }))}
                            type="text"
                            value={form.district}
                          />
                        </label>
                      </div>
                      <div className="mt-5 flex flex-wrap justify-end gap-2">
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg border border-[#CFC7B9] px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6]"
                          disabled={saving}
                          onClick={cancelEditing}
                          type="button"
                        >
                          {t('profile.cancel')}
                        </button>
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                          disabled={saving}
                          type="submit"
                        >
                          {saving ? t('profile.saving') : t('profile.save')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.fullName')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.fullName}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.dateOfBirth')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">
                          {profile.dateOfBirth ? formatDate(profile.dateOfBirth, locale) : t('profile.notSpecified')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.gender')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{genderLabel(profile.gender, t)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.city')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.city || t('profile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.district')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.district || t('profile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <section aria-labelledby="section-health-heading" className="rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-health">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold text-[#0F2747]" id="section-health-heading">
                      {t('profile.healthSection')}
                    </h2>
                    {editingSection !== 'health' && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={() => startEditing('health')}
                        type="button"
                      >
                        {t('profile.edit')}
                      </button>
                    )}
                  </div>

                  {editingSection === 'health' ? (
                    <form className="mt-5" noValidate onSubmit={handleSave}>
                      <div className="grid gap-4">
                        <label className="block">
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.bloodGroup')}</span>
                          <select
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-bloodGroup"
                            onChange={event => setForm(current => ({ ...current, bloodGroup: event.target.value }))}
                            value={form.bloodGroup}
                          >
                            <option value="">{t('profile.notSpecified')}</option>
                            {bloodGroups.map(group => <option key={group} value={group}>{group}</option>)}
                          </select>
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.allergies')}</span>
                          <textarea
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-allergies"
                            maxLength={4000}
                            onChange={event => setForm(current => ({ ...current, allergies: event.target.value }))}
                            rows={3}
                            value={form.allergies}
                          />
                        </label>
                      </div>
                      <div className="mt-5 flex flex-wrap justify-end gap-2">
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg border border-[#CFC7B9] px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6]"
                          disabled={saving}
                          onClick={cancelEditing}
                          type="button"
                        >
                          {t('profile.cancel')}
                        </button>
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                          disabled={saving}
                          type="submit"
                        >
                          {saving ? t('profile.saving') : t('profile.save')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.bloodGroup')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.bloodGroup || t('profile.notSpecified')}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.allergies')}</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-[#0F2747]">{profile.allergies || t('profile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <PatientDocumentsSection />

                <section aria-labelledby="section-history-heading" className="rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-history">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="section-history-heading">
                    {t('profile.historySection')}
                  </h2>
                  <p className="mt-1.5 text-sm text-[#43545F]">{t('profile.historyCopy')}</p>
                  <Link className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-[#2C7A68]/40 bg-[#E4EFE9]/50 px-4 text-sm font-semibold text-[#174E43] hover:bg-[#E4EFE9]" to="/appointments">
                    {t('profile.historyLink')}
                  </Link>
                </section>

                <section aria-labelledby="section-account-heading" className="rounded-2xl border border-[#D9D1C5] bg-[#FCFBF8] p-6 sm:p-7" id="section-account">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="section-account-heading">
                    {t('profile.accountSection')}
                  </h2>
                  <p className="mt-1 text-xs text-[#43545F]">{t('profile.accountNote')}</p>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.email')}</dt>
                      <dd className="mt-1 break-all font-medium text-[#0F2747]">{profile.email}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.role')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('profile.rolePatient')}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.memberSince')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{formatDate(profile.createdAt, locale)}</dd>
                    </div>
                  </dl>
                </section>
              </div>
            </div>
          </>
        )}
      </main>
      <PublicFooter />
    </div>
  )
}
