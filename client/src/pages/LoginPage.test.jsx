// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { LoginPage } from './LoginPage.jsx'

vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const loginMock = vi.fn()
const getGoogleAuthConfigMock = vi.fn()
const signInWithGoogleMock = vi.fn()
const roots = []

vi.mock('../lib/api.js', () => ({
  getGoogleAuthConfig: (...args) => getGoogleAuthConfigMock(...args),
  signInWithGoogle: (...args) => signInWithGoogleMock(...args),
}))

async function renderLogin(initialEntry = '/login') {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <AuthContext.Provider value={{ status: 'anonymous', login: loginMock }}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/" element={<p data-testid="home">Home</p>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </LanguageProvider>,
    )
  })
  return host
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  getGoogleAuthConfigMock.mockResolvedValue({ enabled: false, clientId: null })
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
})

describe('LoginPage role tabs and onboarding integration', () => {
  it('switches between Patient and Doctor login tabs, updates registration link, and reserves non-interactive integration hooks', async () => {
    const host = await renderLogin('/login?returnTo=%2Fappointments%2F5')
    const patientTab = document.getElementById('login-tab-patient')
    const doctorTab = document.getElementById('login-tab-doctor')

    expect(patientTab.getAttribute('aria-selected')).toBe('true')
    expect(doctorTab.getAttribute('aria-selected')).toBe('false')
    expect(host.querySelector('a[href="/register?role=patient&returnTo=%2Fappointments%2F5"]')).not.toBeNull()

    await act(async () => {
      patientTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(doctorTab.getAttribute('aria-selected')).toBe('true')
    expect(host.textContent).toContain('Doctor sign in')
    expect(host.querySelector('a[href="/register?role=doctor&returnTo=%2Fappointments%2F5"]')).not.toBeNull()

    expect(host.querySelector('a[href="/forgot-password"]')).not.toBeNull()
    const reserved = host.querySelector('[data-integration="google-signin"]')
    expect(reserved).not.toBeNull()
    expect(reserved.querySelectorAll('button, a')).toHaveLength(0)
    expect(host.textContent).toContain('administrators also sign in here')
  })

  it('toggles password visibility, validates inputs, and surfaces auth errors in Hindi', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    loginMock.mockRejectedValueOnce({ code: 'INVALID_CREDENTIALS' })

    const host = await renderLogin()
    const passwordInput = document.getElementById('login-password')
    const toggle = host.querySelector('button[aria-label]')
    await act(async () => toggle.click())
    expect(passwordInput.type).toBe('text')

    const emailInput = document.getElementById('login-email')
    await act(async () => {
      Object.getOwnPropertyDescriptor(emailInput.constructor.prototype, 'value').set.call(emailInput, 'asha@example.test')
      emailInput.dispatchEvent(new Event('input', { bubbles: true }))
      Object.getOwnPropertyDescriptor(passwordInput.constructor.prototype, 'value').set.call(passwordInput, 'secure-password-123')
      passwordInput.dispatchEvent(new Event('input', { bubbles: true }))
    })

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(loginMock).toHaveBeenCalledWith({ email: 'asha@example.test', password: 'secure-password-123' })
    expect(host.querySelector('[role="alert"]')).not.toBeNull()
  })

  it('shows Google sign-in container only on Patient tab when Google auth is enabled', async () => {
    getGoogleAuthConfigMock.mockResolvedValueOnce({
      enabled: true,
      clientId: 'test-google-client-id',
      nonce: 'nonce-123',
    })

    const host = await renderLogin()
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('[data-testid="google-signin-container"]')).not.toBeNull()

    const doctorTab = document.getElementById('login-tab-doctor')
    await act(async () => doctorTab.click())
    expect(host.querySelector('[data-testid="google-signin-container"]')).toBeNull()
  })
})
