import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicFooter } from '../components/PublicFooter.jsx'
import { PublicHeader } from '../components/PublicHeader.jsx'
import { useLanguage } from '../hooks/useLanguage.js'
import { getMyDoctorProfile, updateMyDoctorProfile } from '../lib/api.js'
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
  const [editingPractice, setEditingPractice] = useState(false)
  const [activeSection, setActiveSection] = useState('practice')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)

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
        setFeedback({ type: 'error', key: 'profile.invalidFee' })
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
        clinicCity: form.clinicCity.trim() || null,
        clinicDistrict: form.clinicDistrict.trim() || null,
        defaultFee: parsedFee,
      })
      setState({ key: requestKey, profile: updated, error: null })
      setForm(toFormValues(updated))
      setEditingPractice(false)
      setFeedback({ type: 'success', key: 'profile.saved' })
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
    document.getElementById(`doctor-section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const navItems = [
    { id: 'practice', label: t('profile.practiceSection') },
    { id: 'credentials', label: t('profile.credentialsSection') },
    { id: 'verification', label: t('profile.verificationStatus') },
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
            <div className="h-80 rounded-2xl bg-[#EAE5DA]" />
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
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#2C7A68]">{t('profile.doctorEyebrow')}</p>
                    <h1 className="mt-0.5 truncate text-2xl font-semibold tracking-tight text-[#0F2747] sm:text-3xl">{profile.fullName}</h1>
                    <p className="mt-1 truncate text-sm text-[#43545F]">{profile.qualification}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full bg-[#E4EFE9] px-3 py-1 font-semibold text-[#174E43]">
                    {t(statusLabelKey(profile.verification.status))}
                  </span>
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

                <section aria-labelledby="doctor-practice-heading" className="rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="doctor-section-practice">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-practice-heading">{t('profile.practiceSection')}</h2>
                      <p className="mt-1 text-sm text-[#43545F]">{t('profile.practiceNote')}</p>
                    </div>
                    {!editingPractice && (
                      <button
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0F2747]/25 px-4 text-sm font-semibold text-[#0F2747] hover:bg-[#F3EFE6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2C7A68]"
                        onClick={startEditing}
                        type="button"
                      >
                        {t('profile.edit')}
                      </button>
                    )}
                  </div>

                  {editingPractice ? (
                    <form className="mt-5" noValidate onSubmit={handleSubmit}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <label className="block sm:col-span-2">
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.clinicName')}</span>
                          <input
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                            className="mt-1 w-full rounded-lg border border-[#CFC7B9] px-3 py-2.5 text-sm text-[#0F2747] focus:border-[#2C7A68] focus:outline-none"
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
                          <span className="text-sm font-medium text-[#0F2747]">{t('profile.bio')}</span>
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
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.clinicName')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicName || t('profile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.defaultFee')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">
                          {profile.defaultFee !== null && profile.defaultFee !== undefined ? `₹${profile.defaultFee}` : t('profile.notSpecified')}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.clinicCity')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicCity || t('profile.notSpecified')}</dd>
                      </div>
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.clinicDistrict')}</dt>
                        <dd className="mt-1 text-sm font-medium text-[#0F2747]">{profile.clinicDistrict || t('profile.notSpecified')}</dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.bio')}</dt>
                        <dd className="mt-1 whitespace-pre-wrap text-sm font-medium text-[#0F2747]">{profile.bio || t('profile.notSpecified')}</dd>
                      </div>
                    </dl>
                  )}
                </section>

                <section aria-labelledby="doctor-credentials-heading" className="rounded-2xl border border-[#D9D1C5] bg-[#F3EFE6] p-6 sm:p-7" id="doctor-section-credentials">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-credentials-heading">{t('profile.credentialsSection')}</h2>
                  <p className="mt-1 text-xs text-[#43545F]">{t('profile.credentialsNote')}</p>
                  <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.fullName')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{profile.fullName}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.qualification')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{profile.qualification}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.experienceYears')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('profile.yearsCount', { count: profile.experienceYears })}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.specializations')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">
                        {profile.specializations.map(item => specializationDisplayName(language, item.name)).join(' · ')}
                      </dd>
                    </div>
                    {profile.verification.registrationNumber && (
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.registrationNumber')}</dt>
                        <dd className="mt-1 font-medium text-[#0F2747]">{profile.verification.registrationNumber}</dd>
                      </div>
                    )}
                    {profile.verification.issuingAuthority && (
                      <div>
                        <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.issuingAuthority')}</dt>
                        <dd className="mt-1 font-medium text-[#0F2747]">{profile.verification.issuingAuthority}</dd>
                      </div>
                    )}
                  </dl>
                </section>

                <section aria-labelledby="doctor-verification-heading" className="rounded-2xl border border-[#D9D1C5] bg-white p-6 sm:p-7" id="doctor-section-verification">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-verification-heading">{t('profile.verificationStatus')}</h2>
                      <p className="mt-1 text-sm font-semibold text-[#174E43]">{t(statusLabelKey(profile.verification.status))}</p>
                    </div>
                    <Link className="inline-flex min-h-10 items-center rounded-lg border border-[#2C7A68]/40 bg-[#E4EFE9]/50 px-4 text-sm font-semibold text-[#174E43] hover:bg-[#E4EFE9]" to="/doctor/verification">
                      {t('profile.manageVerification')}
                    </Link>
                  </div>
                </section>

                <section aria-labelledby="doctor-account-heading" className="rounded-2xl border border-[#D9D1C5] bg-[#FCFBF8] p-6 sm:p-7" id="doctor-section-account">
                  <h2 className="text-xl font-semibold text-[#0F2747]" id="doctor-account-heading">{t('profile.accountSection')}</h2>
                  <p className="mt-1 text-xs text-[#43545F]">{t('profile.accountNote')}</p>
                  <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.email')}</dt>
                      <dd className="mt-1 break-all font-medium text-[#0F2747]">{profile.email}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-medium uppercase tracking-wide text-[#5B6B76]">{t('profile.role')}</dt>
                      <dd className="mt-1 font-medium text-[#0F2747]">{t('profile.roleDoctor')}</dd>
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
