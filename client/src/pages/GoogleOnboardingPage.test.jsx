// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ProtectedRoute } from '../components/ProtectedRoute.jsx'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { GoogleOnboardingPage } from './GoogleOnboardingPage.jsx'

const api = vi.hoisted(() => ({
  completeGoogleOnboarding: vi.fn(),
}))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const roots = []

function Destination({ testId }) {
  return <p data-testid={testId}>{useLocation().pathname + useLocation().search}</p>
}

async function mountApp(initialEntry, user, refresh = vi.fn()) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <AuthContext.Provider value={{ status: 'authenticated', currentUser: user, refresh }}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route
                path="/google/onboarding"
                element={<ProtectedRoute allowedRoles={['patient']} allowIncompleteOnboarding><GoogleOnboardingPage /></ProtectedRoute>}
              />
              <Route
                path="/appointments"
                element={<ProtectedRoute allowedRoles={['patient']}><Destination testId="appointments" /></ProtectedRoute>}
              />
              <Route path="/doctors/3" element={<Destination testId="booking-dest" />} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </LanguageProvider>,
    )
  })
  return host
}

async function setVal(el, val, eventName = 'input') {
  await act(async () => {
    Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set.call(el, val)
    el.dispatchEvent(new Event(eventName, { bubbles: true }))
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
})

describe('GoogleOnboardingPage and ProtectedRoute onboarding enforcement', () => {
  it('redirects incomplete Google patients away from protected routes to /google/onboarding', async () => {
    const host = await mountApp('/appointments', {
      id: 9,
      fullName: 'Asha Google',
      role: 'patient',
      onboardingRequired: true,
    })
    expect(document.getElementById('google-onboarding-heading')).not.toBeNull()
    expect(host.querySelector('[data-testid="appointments"]')).toBeNull()
  })

  it('validates, submits DOB and Indian location, refreshes auth, and returns to booking destination', async () => {
    const refresh = vi.fn().mockResolvedValue()
    api.completeGoogleOnboarding.mockResolvedValueOnce({ user: { id: 9, onboardingRequired: false } })

    const host = await mountApp('/google/onboarding?returnTo=%2Fdoctors%2F3', {
      id: 9,
      fullName: 'Asha Google',
      role: 'patient',
      onboardingRequired: true,
    }, refresh)

    // Empty submit shows validation errors
    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(api.completeGoogleOnboarding).not.toHaveBeenCalled()
    expect(document.getElementById('onboarding-mobileNumber-error')).not.toBeNull()

    await setVal(document.getElementById('onboarding-mobileNumber'), '9876543210')
    await setVal(document.getElementById('onboarding-dateOfBirth-day'), '15', 'change')
    await setVal(document.getElementById('onboarding-dateOfBirth-month'), '6', 'change')
    await setVal(document.getElementById('onboarding-dateOfBirth-year'), '1994', 'change')
    await setVal(document.getElementById('onboarding-gender'), 'female', 'change')
    await setVal(document.getElementById('onboarding-state'), 'Maharashtra', 'change')
    await setVal(document.getElementById('onboarding-district'), 'Pune')
    await setVal(document.getElementById('onboarding-city'), 'Kothrud')

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(api.completeGoogleOnboarding).toHaveBeenCalledWith({
      fullName: 'Asha Google',
      mobileNumber: '9876543210',
      dateOfBirth: '1994-06-15',
      gender: 'female',
      state: 'Maharashtra',
      district: 'Pune',
      city: 'Kothrud',
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(host.querySelector('[data-testid="booking-dest"]').textContent).toBe('/doctors/3')
  })

  it('allows completing onboarding without gender and supports Hindi labels', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    const refresh = vi.fn().mockResolvedValue()
    api.completeGoogleOnboarding.mockResolvedValueOnce({ user: { id: 9, onboardingRequired: false } })

    const host = await mountApp('/google/onboarding', {
      id: 9,
      fullName: 'Asha Google',
      role: 'patient',
      onboardingRequired: true,
    }, refresh)

    expect(host.textContent).toContain('अपना MedReach अकाउंट सेटअप पूरा करें')
    await setVal(document.getElementById('onboarding-mobileNumber'), '9876543210')
    await setVal(document.getElementById('onboarding-dateOfBirth-day'), '15', 'change')
    await setVal(document.getElementById('onboarding-dateOfBirth-month'), '6', 'change')
    await setVal(document.getElementById('onboarding-dateOfBirth-year'), '1994', 'change')
    await setVal(document.getElementById('onboarding-district'), 'Pune')

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await Promise.resolve()
    })

    expect(api.completeGoogleOnboarding).toHaveBeenCalledWith({
      fullName: 'Asha Google',
      mobileNumber: '9876543210',
      dateOfBirth: '1994-06-15',
      district: 'Pune',
    })
  })
})
