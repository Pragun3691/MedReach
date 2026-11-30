// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { DoctorGoogleOnboardingPage } from './DoctorGoogleOnboardingPage.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mockApi = vi.hoisted(() => ({
  listSpecializations: vi.fn(),
  completeDoctorGoogleOnboarding: vi.fn(),
}))

const mockAuth = vi.hoisted(() => ({
  status: 'authenticated',
  currentUser: { id: 77, fullName: 'Dr. Meera Nair', role: 'doctor', onboardingRequired: true },
  refresh: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../lib/api.js', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    listSpecializations: mockApi.listSpecializations,
    completeDoctorGoogleOnboarding: mockApi.completeDoctorGoogleOnboarding,
  }
})

vi.mock('../hooks/useAuth.js', () => ({
  useAuth: () => mockAuth,
}))

let roots = []

async function renderOnboarding() {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={['/doctor/google/onboarding']}>
        <LanguageProvider>
          <Routes>
            <Route element={<DoctorGoogleOnboardingPage />} path="/doctor/google/onboarding" />
            <Route element={<div data-testid="doctor-verification-page">Verification</div>} path="/doctor/verification" />
          </Routes>
        </LanguageProvider>
      </MemoryRouter>,
    )
  })
  await act(async () => {
    await new Promise(r => setTimeout(r, 0))
  })
  return host
}

function setFieldValue(input, value) {
  const proto = Object.getPrototypeOf(input)
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('DoctorGoogleOnboardingPage', () => {
  beforeEach(() => {
    localStorage.clear()
    mockApi.listSpecializations.mockResolvedValue({
      items: [
        { id: 1, name: 'General Medicine' },
        { id: 2, name: 'Cardiology' },
      ],
    })
    mockApi.completeDoctorGoogleOnboarding.mockReset()
    mockAuth.refresh.mockClear()
  })

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount()
      })
    }
    roots = []
    document.body.innerHTML = ''
  })

  it('validates required fields, submits doctor onboarding, refreshes auth, and redirects to /doctor/verification', async () => {
    mockApi.completeDoctorGoogleOnboarding.mockResolvedValueOnce({
      user: { id: 77, role: 'doctor', onboardingRequired: false },
    })

    const host = await renderOnboarding()

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(mockApi.completeDoctorGoogleOnboarding).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Enter a valid 10-digit Indian mobile number')

    await act(async () => {
      setFieldValue(document.getElementById('doc-onboard-mobile'), '+919876543210')
      setFieldValue(document.getElementById('doc-onboard-qualification'), 'MBBS, MD')
      setFieldValue(document.getElementById('doc-onboard-experience'), '6')
      setFieldValue(document.getElementById('doc-onboard-fee'), '600')
      const checkbox = host.querySelector('input[type="checkbox"]')
      checkbox.click()
    })

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(mockApi.completeDoctorGoogleOnboarding).toHaveBeenCalledWith(
      expect.objectContaining({
        fullName: 'Dr. Meera Nair',
        mobileNumber: '+919876543210',
        qualification: 'MBBS, MD',
        experienceYears: 6,
        specializationIds: [1],
        defaultFee: 600,
      }),
    )
    expect(mockAuth.refresh).toHaveBeenCalled()
    expect(host.querySelector('[data-testid="doctor-verification-page"]')).not.toBeNull()
  })

  it('supports Punjab/Ludhiana/city location selection, specialization retry on error, and rejects invalid mobile numbers', async () => {
    mockApi.listSpecializations
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ items: [{ id: 1, name: 'General Medicine' }] })
    mockApi.completeDoctorGoogleOnboarding.mockResolvedValueOnce({
      user: { id: 77, role: 'doctor', onboardingRequired: false },
    })

    const host = await renderOnboarding()

    expect(host.textContent).toContain('Try again')
    await act(async () => {
      const retryBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Try again')
      retryBtn.click()
    })
    await act(async () => {
      await new Promise(r => setTimeout(r, 0))
    })

    expect(host.textContent).toContain('General Medicine')

    const mobileInput = document.getElementById('doc-onboard-mobile')
    expect(mobileInput.getAttribute('maxLength')).toBe('15')

    await act(async () => {
      setFieldValue(mobileInput, '12345')
      setFieldValue(document.getElementById('doc-onboard-qualification'), 'MBBS')
      setFieldValue(document.getElementById('doc-onboard-experience'), '4')
      host.querySelector('input[type="checkbox"]').click()

      const stateSelect = document.getElementById('doc-onboard-clinic-state')
      setFieldValue(stateSelect, 'Punjab')
    })

    await act(async () => {
      setFieldValue(document.getElementById('doc-onboard-clinic-district'), 'Ludhiana')
      setFieldValue(document.getElementById('doc-onboard-clinic-city'), 'Ludhiana')
    })

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(mockApi.completeDoctorGoogleOnboarding).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Enter a valid 10-digit Indian mobile number')

    await act(async () => {
      setFieldValue(mobileInput, '9876543210')
    })
    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })

    expect(mockApi.completeDoctorGoogleOnboarding).toHaveBeenCalledWith(
      expect.objectContaining({
        mobileNumber: '9876543210',
        clinicState: 'Punjab',
        clinicDistrict: 'Ludhiana',
        clinicCity: 'Ludhiana',
        specializationIds: [1],
      }),
    )
  })
})
