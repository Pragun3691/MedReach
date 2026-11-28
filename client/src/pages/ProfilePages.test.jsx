// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { DoctorAccountProfilePage } from './DoctorAccountProfilePage.jsx'
import { PatientProfilePage } from './PatientProfilePage.jsx'

const auth = vi.hoisted(() => ({ refresh: vi.fn() }))
const api = vi.hoisted(() => ({
  getMyPatientProfile: vi.fn(),
  updateMyPatientProfile: vi.fn(),
  getMyDoctorProfile: vi.fn(),
  updateMyDoctorProfile: vi.fn(),
  getGoogleAuthConfig: vi.fn(),
  linkGoogleAccount: vi.fn(),
  getVerificationStatus: vi.fn(),
  requestEmailVerification: vi.fn(),
  updateAccountContact: vi.fn(),
  requestMobileOtp: vi.fn(),
  confirmMobileOtp: vi.fn(),
}))

vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => ({ refresh: auth.refresh }) }))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))
vi.mock('../components/PatientDocumentsSection.jsx', () => ({
  PatientDocumentsSection: () => <section data-testid="patient-documents-section">Medical documents</section>,
}))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(element, value) {
  const prototype = element instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : element instanceof HTMLSelectElement
      ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype
  const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
  descriptor.set.call(element, value)
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
}

async function renderComponent(element) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<LanguageProvider><MemoryRouter>{element}</MemoryRouter></LanguageProvider>)
    await Promise.resolve()
    await Promise.resolve()
  })
  return { host, root }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  auth.refresh.mockResolvedValue({})
})
afterEach(() => document.body.replaceChildren())

describe('PatientProfilePage', () => {
  const samplePatient = {
    id: 10,
    fullName: 'Asha Devi',
    email: 'asha@example.test',
    role: 'patient',
    createdAt: '2026-01-10T08:00:00.000Z',
    dateOfBirth: '1990-04-12',
    gender: 'female',
    city: 'Jaipur',
    district: 'Jaipur',
    bloodGroup: 'O+',
    allergies: 'Penicillin',
  }

  it('displays read-only personal/health info initially, enters edit mode, validates, and saves edits', async () => {
    api.getMyPatientProfile.mockResolvedValue({ profile: samplePatient })
    api.updateMyPatientProfile.mockResolvedValue({
      profile: { ...samplePatient, fullName: 'Asha Sharma', city: 'Udaipur' },
    })

    const { host, root } = await renderComponent(<PatientProfilePage />)
    expect(host.textContent).toContain('asha@example.test')
    expect(host.querySelector('#patient-profile-fullName')).toBeNull()
    expect(host.querySelector('[data-testid="patient-documents-section"]')).not.toBeNull()
    expect(host.querySelector('a[href="/appointments"]')).not.toBeNull()

    const editButtons = [...host.querySelectorAll('button')].filter(btn => btn.textContent === 'Edit')
    expect(editButtons.length).toBeGreaterThanOrEqual(2)
    await act(async () => {
      editButtons[0].click()
    })

    await act(async () => {
      setInputValue(host.querySelector('#patient-profile-fullName'), 'A')
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.textContent).toContain('Enter a full name of 2 to 120 characters.')
    expect(api.updateMyPatientProfile).not.toHaveBeenCalled()

    await act(async () => {
      setInputValue(host.querySelector('#patient-profile-fullName'), 'Asha Sharma')
      setInputValue(host.querySelector('#patient-profile-city'), 'Udaipur')
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(api.updateMyPatientProfile).toHaveBeenCalledWith({
      fullName: 'Asha Sharma',
      dateOfBirth: '1990-04-12',
      gender: 'female',
      state: null,
      city: 'Udaipur',
      district: 'Jaipur',
      bloodGroup: 'O+',
      allergies: 'Penicillin',
    })
    expect(auth.refresh).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('Your profile has been updated.')
    expect(host.querySelector('#patient-profile-fullName')).toBeNull()
    await act(async () => root.unmount())
  })

  it('requires current password before showing Google linking control on PatientProfilePage', async () => {
    api.getMyPatientProfile.mockResolvedValue({ profile: samplePatient })
    api.getGoogleAuthConfig.mockResolvedValue({
      enabled: true,
      clientId: 'test-google-client-id',
      nonce: 'nonce-link',
    })
    const { host, root } = await renderComponent(<PatientProfilePage />)
    await act(async () => { await Promise.resolve() })

    expect(host.querySelector('[data-testid="google-link-section"]')).not.toBeNull()
    expect(host.querySelector('[data-testid="google-link-container"]')).toBeNull()

    await act(async () => setInputValue(document.getElementById('patient-google-link-password'), 'MyCurrentPassword2026'))
    expect(host.querySelector('[data-testid="google-link-container"]')).not.toBeNull()
    await act(async () => root.unmount())
  })

  it('displays persistent Google Connected status and hides linking form when already linked', async () => {
    api.getMyPatientProfile.mockResolvedValue({
      profile: { ...samplePatient, googleLinked: true, googleEmail: 'asha.google@gmail.com' },
    })
    api.getGoogleAuthConfig.mockResolvedValue({
      enabled: true,
      clientId: 'test-google-client-id',
      nonce: 'nonce-linked',
    })
    const { host, root } = await renderComponent(<PatientProfilePage />)
    await act(async () => { await Promise.resolve() })

    expect(host.querySelector('[data-testid="google-connected-badge"]').textContent).toContain('Google Connected')
    expect(host.textContent).toContain('asha.google@gmail.com')
    expect(document.getElementById('patient-google-link-password')).toBeNull()
    expect(host.querySelector('[data-testid="google-link-container"]')).toBeNull()
    await act(async () => root.unmount())
  })

  it('displays unverified email status and sends verification email from ContactVerificationCard', async () => {
    api.getMyPatientProfile.mockResolvedValue({ profile: samplePatient })
    api.getVerificationStatus.mockResolvedValue({
      email: 'asha@example.test',
      emailVerified: false,
      mobileNumber: null,
      mobileVerified: false,
      delivery: { emailConfigured: true, smsConfigured: false },
      enforcement: { requireVerifiedEmail: false, requireVerifiedMobile: false },
    })
    api.requestEmailVerification.mockResolvedValue({ sent: true })

    const { host, root } = await renderComponent(<PatientProfilePage />)
    await act(async () => { await Promise.resolve() })

    expect(host.querySelector('[data-testid="email-verification-badge"]').textContent).toBe('Unverified')
    const sendBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Send verification email')
    await act(async () => { sendBtn.click(); await Promise.resolve() })

    expect(api.requestEmailVerification).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('verification link has been sent')
    expect(host.querySelector('[data-testid="mobile-verification-badge"]').textContent).toBe('Unverified')

    api.requestMobileOtp.mockRejectedValueOnce({ code: 'DELIVERY_PROVIDER_UNAVAILABLE' })
    await act(async () => setInputValue(document.getElementById('contact-mobile-input'), '9876543210'))
    const otpForm = document.getElementById('contact-mobile-input').closest('form')
    await act(async () => {
      otpForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })
    expect(host.textContent).toContain('Mobile OTP delivery is not configured on this server.')
    await act(async () => root.unmount())
  })

  it('renders Hindi translations when Hindi language is selected', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    api.getMyPatientProfile.mockResolvedValue({ profile: samplePatient })

    const { host, root } = await renderComponent(<PatientProfilePage />)
    expect(host.textContent).toContain('व्यक्तिगत विवरण')
    expect(host.textContent).toContain('देखभाल और कंसल्टेशन')
    await act(async () => root.unmount())
  })
})

describe('DoctorAccountProfilePage', () => {
  const sampleDoctor = {
    id: 20,
    fullName: 'Dr. Vikram Rao',
    email: 'vikram@example.test',
    role: 'doctor',
    createdAt: '2026-01-05T08:00:00.000Z',
    qualification: 'MBBS, MD',
    experienceYears: 12,
    specializations: [{ id: 1, name: 'General Medicine' }],
    bio: 'General physician',
    clinicName: 'Care Clinic',
    clinicCity: 'Pune',
    clinicDistrict: 'Pune',
    defaultFee: 500,
    verification: {
      status: 'approved',
      registrationNumber: 'MCI-998877',
      issuingAuthority: 'National Medical Commission',
    },
  }

  it('displays read-only verified credentials separately from private account info and updates safe practice fields', async () => {
    api.getMyDoctorProfile.mockResolvedValue({ profile: sampleDoctor })
    api.updateMyDoctorProfile.mockResolvedValue({
      profile: { ...sampleDoctor, bio: 'Updated bio', defaultFee: 650 },
    })

    const { host, root } = await renderComponent(<DoctorAccountProfilePage />)
    expect(host.textContent).toContain('vikram@example.test')
    expect(host.textContent).toContain('MCI-998877')
    expect(host.textContent).toContain('MBBS, MD')
    expect(host.textContent).toContain('Approved')
    expect(host.querySelector('#doctor-profile-defaultFee')).toBeNull()
    expect(host.querySelector('a[href="/doctor/verification"]')).not.toBeNull()

    const editBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent === 'Edit')
    await act(async () => {
      editBtn.click()
    })

    await act(async () => {
      setInputValue(host.querySelector('#doctor-profile-defaultFee'), '-5')
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.textContent).toContain('Enter a fee between 0 and 100,000, or leave blank.')
    expect(api.updateMyDoctorProfile).not.toHaveBeenCalled()

    await act(async () => {
      setInputValue(host.querySelector('#doctor-profile-bio'), 'Updated bio')
      setInputValue(host.querySelector('#doctor-profile-defaultFee'), '650')
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(api.updateMyDoctorProfile).toHaveBeenCalledWith({
      bio: 'Updated bio',
      clinicName: 'Care Clinic',
      clinicState: null,
      clinicCity: 'Pune',
      clinicDistrict: 'Pune',
      defaultFee: 650,
    })
    expect(host.textContent).toContain('Your profile has been updated.')
    await act(async () => root.unmount())
  })

  it('does not label pending doctor credentials as verified', async () => {
    api.getMyDoctorProfile.mockResolvedValue({
      profile: {
        ...sampleDoctor,
        verification: { status: 'pending', registrationNumber: 'MH-2026-402', issuingAuthority: 'Test Council' },
      },
    })

    const { host, root } = await renderComponent(<DoctorAccountProfilePage />)
    expect(host.textContent).toContain('Submitted credentials (unverified)')
    expect(host.textContent).not.toContain('Verified credentials (read-only)')
    await act(async () => root.unmount())
  })
})
