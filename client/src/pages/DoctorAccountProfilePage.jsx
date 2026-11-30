import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ContactVerificationCard } from '../components/ContactVerificationCard.jsx'
import { GoogleLinkingSection } from '../components/GoogleLinkingSection.jsx'
import { IndianLocationFields } from '../components/IndianLocationFields.jsx'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { getGoogleAuthConfig, getMyDoctorProfile, updateMyDoctorProfile } from '../lib/api.js'
import { specializationDisplayName } from '../i18n/messages.js'

function getInitials(fullName = '') {
  const cleaned = fullName.replace(/^Dr\.\s*/i, '').trim()
  const parts = cleaned.split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'DR'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
}

function toFormValues(profile) {
  return {
    bio: profile.bio ?? '',
    clinicName: profile.clinicName ?? '',
    clinicState: profile.clinicState ?? '',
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
  if (status === 'approved') return 'accountProfile.statusApproved'
  if (status === 'pending') return 'accountProfile.statusPending'
  if (status === 'rejected') return 'accountProfile.statusRejected'
  return 'accountProfile.statusMissing'
}

export function DoctorAccountProfilePage() {
  const { language, locale, t } = useLanguage()
  const [requestVersion, setRequestVersion] = useState(0)
  const [state, setState] = useState({ key: null, profile: null, error: null })
  const [form, setForm] = useState(null)
  const [editingPractice, setEditingPractice] = useState(false)
  const [activeSection, setActiveSection] = useState('practice')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [googleConfig, setGoogleConfig] = useState({ enabled: false, clientId: null, nonce: null })

  const requestKey = String(requestVersion)
  const retry = useCallback(() => setRequestVersion(value => value + 1), [])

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

  function startEditing() {
    if (!profile) return
    setForm(toFormValues(profile))
    setFeedback(null)
    setEditingPractice(true)
  }

  function cancelEditing() {
    if (profile) setForm(toFormValues(profile))
    setFeedback(null)
    setEditingPractice(false)
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (!form || saving) return

    let parsedFee = null
    if (form.defaultFee.trim() !== '') {
      const numeric = Number(form.defaultFee)
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100000) {
        setFeedback({ type: 'error', key: 'accountProfile.invalidFee' })
        return
      }
      parsedFee = numeric
    }

    setSaving(true)
    setFeedback(null)
    try {
      const { profile: updated } = await updateMyDoctorProfile({
        bio: form.bio.trim() || null,
        clinicName: form.clinicName.trim() || null,
        clinicState: form.clinicState || null,
        clinicCity: form.clinicCity.trim() || null,
        clinicDistrict: form.clinicDistrict.trim() || null,
        defaultFee: parsedFee,
      })
      setState({ key: requestKey, profile: updated, error: null })
      setForm(toFormValues(updated))
      setEditingPractice(false)
      setFeedback({ type: 'success', key: 'accountProfile.saved' })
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
    document.getElementById(`doctor-section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  useEffect(() => {
    if (loading || !profile || typeof IntersectionObserver !== 'function') return undefined
    const sectionIds = ['practice', 'credentials', 'verification', 'account']
    const observer = new IntersectionObserver(
      entries => {
        const visible = entries
          .filter(entry => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) {
          setActiveSection(visible[0].target.id.replace('doctor-section-', ''))
        }
      },
      { rootMargin: '-20% 0px -60% 0px', threshold: 0.05 },
    )
    for (const id of sectionIds) {
      const el = document.getElementById(`doctor-section-${id}`)
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [loading, profile])

  const credentialsApproved = profile?.verification?.status === 'approved'
  const navItems = [
    { id: 'practice', label: t('accountProfile.practiceSection') },
    { id: 'credentials', label: credentialsApproved ? t('accountProfile.credentialsSection') : t('accountProfile.credentialsSectionPending') },
    { id: 'verification', label: t('accountProfile.verificationStatus') },
    { id: 'account', label: t('accountProfile.accountSection') },
  ]

  const feedbackMessage = feedback ? (feedback.key ? t(feedback.key) : feedback.rawMessage) : ''

  return (
    <div className="min-h-screen bg-[#F8F6F1] text-[#0F2747]">
      <PublicHeader allowLanguageToggle editorial />
      <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8 lg:py-10">
        {loading && (
          <div aria-label={t('accountProfile.loading')} className="space-y-4 animate-pulse">
            <div className="h-28 rounded-2xl bg-[#EAE5DA]" />
            <div className="h-80 rounded-2xl bg-[#EAE5DA]" />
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
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('accountProfile.doctorEyebrow')}</p>
                    <h1 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-[#0F2747] sm:text-3xl">{profile.fullName}</h1>
                    <p className="mt-1 truncate text-sm text-[#43545F]">{profile.qualification}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-[#E4EFE9] px-3 py-1 font-semibold text-[#174E43]">
                    {t(statusLabelKey(profile.verification.status))}
                  </span>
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

                <section aria-labelledby="doctor-practice-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="doctor-section-practice">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-practice-heading">{t('accountProfile.practiceSection')}</h2>
                      <p className="mt-1 text-sm text-[#43545F]">{t('accountProfile.practiceNote')}</p>
                    </div>
                    {!editingPractice && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={startEditing}
                        type="button"
                      >
                        {t('accountProfile.edit')}
                      </button>
                    )}
                  </div>

                  {editingPractice ? (
                    <form className="mt-5" noValidate onSubmit={handleSubmit}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.clinicName')}</span>
                          <input
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="doctor-profile-clinicName"
                            maxLength={160}
                            onChange={event => setForm(current => ({ ...current, clinicName: event.target.value }))}
                            type="text"
                            value={form.clinicName}
                          />
                        </label>
                        <div className="sm:col-span-2">
                          <IndianLocationFields
                            cityLabel={t('accountProfile.clinicCity')}
                            cityValue={form.clinicCity}
                            districtLabel={t('accountProfile.clinicDistrict')}
                            districtValue={form.clinicDistrict}
                            idPrefix="doctor-profile"
                            onChange={({ state, district, city }) => setForm(current => ({ ...current, clinicState: state, clinicDistrict: district, clinicCity: city }))}
                            stateValue={form.clinicState}
                          />
                        </div>
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.defaultFee')}</span>
                          <input
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                          <span className="text-sm font-medium text-[#0F2747]">{t('accountProfile.bio')}</span>
                          <textarea
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
                            id="doctor-profile-bio"
                            maxLength={4000}
                            onChange={event => setForm(current => ({ ...current, bio: event.target.value }))}
                            rows={4}
                            value={form.bio}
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
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.clinicName')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicName || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.defaultFee')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">
                          {profile.defaultFee !== null && profile.defaultFee !== undefined ? `₹${profile.defaultFee}` : t('accountProfile.notSpecified')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.stateUt')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicState || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.clinicCity')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicCity || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.clinicDistrict')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicDistrict || t('accountProfile.notSpecified')}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.bio')}</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-[#0F2747]">{profile.bio || t('accountProfile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <section aria-labelledby="doctor-credentials-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-[#F3EFE6] p-6 sm:p-7" id="doctor-section-credentials">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-credentials-heading">
                    {credentialsApproved ? t('accountProfile.credentialsSection') : t('accountProfile.credentialsSectionPending')}
                  </h2>
                  <p className="mt-1 text-xs text-[#43545F]">
                    {credentialsApproved ? t('accountProfile.credentialsNote') : t('accountProfile.credentialsPendingNote')}
                  </p>
                  <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.fullName')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{profile.fullName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.qualification')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{profile.qualification}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.experienceYears')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('accountProfile.yearsCount', { count: profile.experienceYears })}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.specializations')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">
                        {profile.specializations.map(item => specializationDisplayName(language, item.name)).join(' · ')}
                      </dd>
                    </div>
                    {profile.verification.registrationNumber && (
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.registrationNumber')}</dt>
                        <dd className="mt-1 font-medium text-[#0F2747]">{profile.verification.registrationNumber}</dd>
                      </div>
                    )}
                    {profile.verification.issuingAuthority && (
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.issuingAuthority')}</dt>
                        <dd className="mt-1 font-medium text-[#0F2747]">{profile.verification.issuingAuthority}</dd>
                      </div>
                    )}
                  </dl>
                </section>

                <section aria-labelledby="doctor-verification-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="doctor-section-verification">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-verification-heading">{t('accountProfile.verificationStatus')}</h2>
                      <p className="mt-1 text-sm font-semibold text-[#174E43]">{t(statusLabelKey(profile.verification.status))}</p>
                    </div>
                    <Link className="inline-flex min-h-10 items-center rounded-lg border border-[#2C7A68]/40 bg-[#E4EFE9]/50 px-4 text-sm font-semibold text-[#174E43] hover:bg-[#E4EFE9]" to="/doctor/verification">
                      {t('accountProfile.manageVerification')}
                    </Link>
                  </div>
                </section>

                <section aria-labelledby="doctor-account-heading" className="scroll-mt-24 rounded-2xl border border-[#D9D1C5] bg-[#FCFBF8] p-6 sm:p-7" id="doctor-section-account">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-account-heading">{t('accountProfile.accountSection')}</h2>
                  <p className="mt-1 text-xs text-[#43545F]">{t('accountProfile.accountNote')}</p>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.email')}</dt>
                      <dd className="mt-1 break-all font-medium text-[#0F2747]">{profile.email}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.role')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('accountProfile.roleDoctor')}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('accountProfile.memberSince')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{formatDate(profile.createdAt, locale)}</dd>
                    </div>
                  </dl>
                  <ContactVerificationCard />
                  <GoogleLinkingSection
                    googleConfig={googleConfig}
                    googleEmail={profile.googleEmail}
                    googleLinked={profile.googleLinked}
                    inputId="doctor-google-link-password"
                    onConfigRefresh={setGoogleConfig}
                    onLinked={() => setState(current => (current.profile ? { ...current, profile: { ...current.profile, googleLinked: true } } : current))}
                  />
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
