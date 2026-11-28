import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ContactVerificationCard } from '../components/ContactVerificationCard.jsx'
import { DateOfBirthField } from '../components/DateOfBirthField.jsx'
import { GoogleSignInButton } from '../components/GoogleSignInButton.jsx'
import { IndianLocationFields } from '../components/IndianLocationFields.jsx'
import { PatientDocumentsSection } from '../components/PatientDocumentsSection.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useAuth } from '../hooks/useAuth.js'
import { useLanguage } from '../hooks/useLanguage.js'
import { getGoogleAuthConfig, getMyPatientProfile, linkGoogleAccount, updateMyPatientProfile } from '../lib/api.js'
import { validateDateOfBirthValue } from '../lib/dateOfBirth.js'
import { mapGoogleAuthError } from '../lib/googleAuthErrors.js'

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
    state: profile.state ?? '',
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
  if (gender === 'male') return t('accountProfile.genderMale')
  if (gender === 'female') return t('accountProfile.genderFemale')
  if (gender === 'non-binary') return t('accountProfile.genderNonBinary')
  if (gender === 'other') return t('accountProfile.genderOther')
  if (gender === 'prefer_not_to_say') return t('accountProfile.genderPreferNot')
  return t('accountProfile.notSpecified')
}

export function PatientProfilePage() {
  const { locale, t } = useLanguage()
  const { refresh } = useAuth()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, profile: null, error: null })
  const [form, setForm] = useState(null)
  const [editingSection, setEditingSection] = useState(null)
  const [activeSection, setActiveSection] = useState('personal')
  const [dobIncomplete, setDobIncomplete] = useState(false)
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [googleConfig, setGoogleConfig] = useState({ enabled: false, clientId: null, nonce: null })
  const [linkPassword, setLinkPassword] = useState('')
  const [linkingGoogle, setLinkingGoogle] = useState(false)
  const [linkFeedback, setLinkFeedback] = useState(null)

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
    setDobIncomplete(false)
    setFeedback(null)
    setEditingSection(section)
  }

  function cancelEditing() {
    if (profile) setForm(toFormValues(profile))
    setDobIncomplete(false)
    setFeedback(null)
    setEditingSection(null)
  }

  async function handleSave(event) {
    event.preventDefault()
    if (!form || saving) return

    const trimmedName = form.fullName.trim()
    if (trimmedName.length < 2 || trimmedName.length > 120) {
      setFeedback({ type: 'error', key: 'accountProfile.invalidName' })
      return
    }

    const dobError = validateDateOfBirthValue(form.dateOfBirth, { incomplete: dobIncomplete, t })
    if (dobError) {
      setFeedback({ type: 'error', rawMessage: dobError })
      return
    }

    setSaving(true)
    setFeedback(null)
    try {
      const payload = {
        fullName: trimmedName,
        dateOfBirth: form.dateOfBirth || null,
        gender: form.gender || null,
        state: form.state || null,
        city: form.city.trim() || null,
        district: form.district.trim() || null,
        bloodGroup: form.bloodGroup || null,
        allergies: form.allergies.trim() || null,
      }
      const { profile: updated } = await updateMyPatientProfile(payload)
      setState({ key: requestKey, profile: updated, error: null })
      setForm(toFormValues(updated))
      setEditingSection(null)
      setFeedback({ type: 'success', key: 'accountProfile.saved' })
      await refresh()
    } catch (error) {
      setFeedback({
        type: 'error',
        ...(error.message ? { rawMessage: error.message } : { key: 'accountProfile.saveError' }),
      })
    } finally {
      setSaving(false)
    }
  }

  function jumpToSection(id) {
    setActiveSection(id)
    document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  useEffect(() => {
    if (loading || !profile || typeof IntersectionObserver !== 'function') return undefined
    const sectionIds = ['personal', 'health', 'documents', 'history', 'account']
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(entry => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) {
          setActiveSection(visible[0].target.id.replace('section-', ''))
        }
      },
      { rootMargin: '-20% 0px -60% 0px', threshold: 0.05 },
    )
    for (const id of sectionIds) {
      const el = document.getElementById(`section-${id}`)
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [loading, profile])

  const navItems = [
    { id: 'personal', label: t('accountProfile.personalSection') },
    { id: 'health', label: t('accountProfile.healthSection') },
    { id: 'documents', label: t('accountProfile.documentsSection') },
    { id: 'history', label: t('accountProfile.historySection') },
    { id: 'account', label: t('accountProfile.accountSection') },
  ]

  const feedbackMessage = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''

  return (
    <div className="min-h-screen bg-[#F8F6F1] text-[#0F2747]">
      <PublicHeader editorial />
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 lg:py-10">
        {loading && (
          <div aria-label={t('accountProfile.loading')} className="space-y-4 animate-pulse">
            <div className="h-28 rounded-2xl bg-[#EAE5DA]" />
            <div className="h-72 rounded-2xl bg-[#EAE5DA]" />
          </div>
        )}

        {!loading && state.error && (
          <section className="rounded-2xl border border-[#D9D1C5] bg-white p-6">
            <h1 className="text-lg font-semibold">{t('accountProfile.loadError')}</h1>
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
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('accountProfile.patientEyebrow')}</p>
                    <h1 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-[#0F2747] sm:text-3xl">{profile.fullName}</h1>
                    <p className="mt-1 truncate text-sm text-[#43545F]">{profile.email}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-[#E4EFE9] px-3 py-1 font-semibold text-[#174E43]">{t('accountProfile.rolePatient')}</span>
                  <span className="rounded-full border border-[#D9D1C5] bg-[#F8F6F1] px-3 py-1 text-[#43545F]">
                    {t('accountProfile.memberSince')}: {formatDate(profile.createdAt, locale)}
                  </span>
                </div>
              </div>
            </header>

            <nav aria-label={t('accountProfile.navLabel')} className="mb-6 flex flex-wrap gap-2 lg:hidden">
              {navItems.map(item => (
                <button
                  aria-current={activeSection === item.id ? 'true' : undefined}
                  className={`min-h-10 rounded-full border px-4 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68] ${activeSection === item.id ? 'border-[#0F2747] bg-[#0F2747] text-white' : 'border-[#D9D1C5] bg-white text-[#43545F] hover:text-[#0F2747]'}`}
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
                <nav aria-label={t('accountProfile.navLabel')} className="rounded-2xl border border-[#D9D1C5] bg-white p-2.5">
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

                <section aria-labelledby="section-personal-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-personal">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold text-[#0F2747]" id="section-personal-heading">
                      {t('accountProfile.personalSection')}
                    </h2>
                    {editingSection !== 'personal' && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={() => startEditing('personal')}
                        type="button"
                      >
                        {t('accountProfile.edit')}
                      </button>
                    )}
                  </div>

                  {editingSection === 'personal' ? (
                    <form className="mt-5" noValidate onSubmit={handleSave}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.fullName')}</span>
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
                        <div className="sm:col-span-2">
                          <DateOfBirthField
                            id="patient-profile-dob"
                            label={t('accountProfile.dateOfBirth')}
                            onChange={(nextValue, state) => {
                              setDobIncomplete(Boolean(state?.incomplete))
                              setForm(current => ({ ...current, dateOfBirth: nextValue }))
                            }}
                            value={form.dateOfBirth}
                          />
                        </div>
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.gender')}</span>
                          <select
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-gender"
                            onChange={event => setForm(current => ({ ...current, gender: event.target.value }))}
                            value={form.gender}
                          >
                            <option value="">{t('accountProfile.notSpecified')}</option>
                            <option value="male">{t('accountProfile.genderMale')}</option>
                            <option value="female">{t('accountProfile.genderFemale')}</option>
                            <option value="non-binary">{t('accountProfile.genderNonBinary')}</option>
                            <option value="other">{t('accountProfile.genderOther')}</option>
                            <option value="prefer_not_to_say">{t('accountProfile.genderPreferNot')}</option>
                          </select>
                        </label>
                        <div className="sm:col-span-2">
                          <IndianLocationFields
                            cityLabel={t('accountProfile.city')}
                            cityValue={form.city}
                            districtLabel={t('accountProfile.district')}
                            districtValue={form.district}
                            idPrefix="patient-profile"
                            onChange={({ state, district, city }) => setForm(current => ({ ...current, state, district, city }))}
                            stateValue={form.state}
                          />
                        </div>
                      </div>
                      <div className="mt-5 flex flex-wrap justify-end gap-2">
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg border border-[#CFC7B9] px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6]"
                          disabled={saving}
                          onClick={cancelEditing}
                          type="button"
                        >
                          {t('accountProfile.cancel')}
                        </button>
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                          disabled={saving}
                          type="submit"
                        >
                          {saving ? t('accountProfile.saving') : t('accountProfile.save')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.fullName')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.fullName}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.dateOfBirth')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">
                          {profile.dateOfBirth ? formatDate(profile.dateOfBirth, locale) : t('accountProfile.notSpecified')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.gender')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{genderLabel(profile.gender, t)}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.stateUt')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.state || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.city')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.city || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.district')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.district || t('accountProfile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <section aria-labelledby="section-health-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-health">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-semibold text-[#0F2747]" id="section-health-heading">
                      {t('accountProfile.healthSection')}
                    </h2>
                    {editingSection !== 'health' && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={() => startEditing('health')}
                        type="button"
                      >
                        {t('accountProfile.edit')}
                      </button>
                    )}
                  </div>

                  {editingSection === 'health' ? (
                    <form className="mt-5" noValidate onSubmit={handleSave}>
                      <div className="grid gap-4">
                        <label className="block">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.bloodGroup')}</span>
                          <select
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="patient-profile-bloodGroup"
                            onChange={event => setForm(current => ({ ...current, bloodGroup: event.target.value }))}
                            value={form.bloodGroup}
                          >
                            <option value="">{t('accountProfile.notSpecified')}</option>
                            {bloodGroups.map(group => <option key={group} value={group}>{group}</option>)}
                          </select>
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.allergies')}</span>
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
                          {t('accountProfile.cancel')}
                        </button>
                        <button
                          className="inline-flex min-h-10 items-center rounded-lg bg-[#2C7A68] px-5 text-sm font-semibold text-white hover:bg-[#226152] disabled:opacity-60"
                          disabled={saving}
                          type="submit"
                        >
                          {saving ? t('accountProfile.saving') : t('accountProfile.save')}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <dl className="mt-5 grid gap-4 sm:grid-cols-2">
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.bloodGroup')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.bloodGroup || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.allergies')}</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-[#0F2747]">{profile.allergies || t('accountProfile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <PatientDocumentsSection />

                <section aria-labelledby="section-history-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="section-history">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="section-history-heading">
                    {t('accountProfile.historySection')}
                  </h2>
                  <p className="mt-1.5 text-sm text-[#43545F]">{t('accountProfile.historyCopy')}</p>
                  <Link className="mt-4 inline-flex min-h-10 items-center rounded-lg border border-[#2C7A68]/40 bg-[#E4EFE9]/50 px-4 text-sm font-semibold text-[#174E43] hover:bg-[#E4EFE9]" to="/appointments">
                    {t('accountProfile.historyLink')}
                  </Link>
                </section>

                <section aria-labelledby="section-account-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-[#FCFBF8] p-6 sm:p-7" id="section-account">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="section-account-heading">
                    {t('accountProfile.accountSection')}
                  </h2>
                  <p className="mt-1 text-xs text-[#43545F]">{t('accountProfile.accountNote')}</p>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.email')}</dt>
                      <dd className="mt-1 break-all font-medium text-[#0F2747]">{profile.email}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.role')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('accountProfile.rolePatient')}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.memberSince')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{formatDate(profile.createdAt, locale)}</dd>
                    </div>
                  </dl>
                  <ContactVerificationCard />
                  {(profile.googleLinked || googleConfig.enabled) && (
                    <div className="mt-6 border-t border-[#EAE5DA] pt-5" data-testid="google-link-section">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-base font-semibold text-[#0F2747]">{t('googleAuth.linkHeading')}</h3>
                        {profile.googleLinked && (
                          <span className="rounded-full bg-[#E4EFE9] px-3 py-1 text-xs font-semibold text-[#174E43]" data-testid="google-connected-badge">
                            {t('googleAuth.connectedBadge')}
                          </span>
                        )}
                      </div>
                      {linkFeedback && (
                        <p
                          className={`mt-3 rounded-lg px-3 py-2 text-xs font-medium ${linkFeedback.type === 'success' ? 'bg-[#E4EFE9] text-[#174E43]' : 'bg-red-50 text-red-700'}`}
                          role={linkFeedback.type === 'error' ? 'alert' : 'status'}
                        >
                          {linkFeedback.text}
                        </p>
                      )}
                      {profile.googleLinked ? (
                        <p className="mt-2 text-xs leading-relaxed text-[#43545F]">
                          {t('googleAuth.connectedCopy')}
                          {profile.googleEmail ? ` (${profile.googleEmail})` : ''}
                        </p>
                      ) : (
                        <>
                          <p className="mt-1 text-xs leading-relaxed text-[#43545F]">{t('googleAuth.linkCopy')}</p>
                          <div className="mt-3 max-w-sm space-y-3">
                            <label className="block">
                              <span className="text-xs font-semibold text-[#0F2747]">{t('googleAuth.currentPasswordLabel')}</span>
                              <input
                                autoComplete="current-password"
                                className="mt-1 w-full rounded-lg border border-[#CFC7B9] bg-white px-3 py-2 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                                disabled={linkingGoogle}
                                id="patient-google-link-password"
                                onChange={event => {
                                  setLinkPassword(event.target.value)
                                  setLinkFeedback(null)
                                }}
                                type="password"
                                value={linkPassword}
                              />
                            </label>
                            {linkPassword.length > 0 ? (
                              <GoogleSignInButton
                                config={googleConfig}
                                disabled={linkingGoogle}
                                onCredential={async credential => {
                                  setLinkingGoogle(true)
                                  setLinkFeedback(null)
                                  try {
                                    await linkGoogleAccount({ credential, currentPassword: linkPassword })
                                    setLinkPassword('')
                                    setLinkFeedback({ type: 'success', text: t('googleAuth.linkSuccess') })
                                    setState(current => current.profile ? {
                                      ...current,
                                      profile: { ...current.profile, googleLinked: true },
                                    } : current)
                                    setRequestVersion(value => value + 1)
                                  } catch (error) {
                                    setLinkFeedback({ type: 'error', text: mapGoogleAuthError(error, t) })
                                    try {
                                      const refreshed = await getGoogleAuthConfig?.()
                                      if (refreshed?.enabled && refreshed?.clientId) setGoogleConfig(refreshed)
                                    } catch {
                                      // Ignore refresh error.
                                    }
                                  } finally {
                                    setLinkingGoogle(false)
                                  }
                                }}
                                onError={message => setLinkFeedback({ type: 'error', text: message })}
                                testId="google-link-container"
                              />
                            ) : (
                              <p className="text-xs text-[#5B6B76]">{t('googleAuth.currentPasswordRequired')}</p>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  )}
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
