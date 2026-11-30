// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { ForgotPasswordPage } from './ForgotPasswordPage.jsx'
import { ResetPasswordPage } from './ResetPasswordPage.jsx'
import { VerifyEmailPage } from './VerifyEmailPage.jsx'

const api = vi.hoisted(() => ({
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  confirmEmailVerification: vi.fn(),
}))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true
const roots = []

async function renderRoute(initialEntry, element) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => {
    root.render(
      <LanguageProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="*" element={element} />
          </Routes>
        </MemoryRouter>
      </LanguageProvider>,
    )
  })
  return host
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
})

describe('Password recovery and email verification pages', () => {
  it('surfaces unconfigured delivery provider error and generic reset confirmation in ForgotPasswordPage', async () => {
    api.requestPasswordReset
      .mockRejectedValueOnce({ code: 'DELIVERY_PROVIDER_UNAVAILABLE' })
      .mockResolvedValueOnce({ message: 'If an account matches that email, a password reset link has been sent.' })

    const host = await renderRoute('/forgot-password', <ForgotPasswordPage />)
    const emailInput = document.getElementById('forgot-email')
    await act(async () => {
      Object.getOwnPropertyDescriptor(emailInput.constructor.prototype, 'value').set.call(emailInput, 'asha@clinic.org')
      emailInput.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.querySelector('[role="alert"]').textContent).toContain('Email delivery is not configured')

    await act(async () => {
      host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(host.querySelector('[role="status"]').textContent).toContain('If an account matches')
  })

  it('validates token/password and submits ResetPasswordPage and VerifyEmailPage', async () => {
    const validToken = 'a'.repeat(64)
    api.resetPassword.mockResolvedValueOnce({ message: 'Your password has been updated.' })
    api.confirmEmailVerification.mockResolvedValueOnce({ verified: true })

    const resetHost = await renderRoute(`/reset-password?token=${validToken}`, <ResetPasswordPage />)
    const p1 = document.getElementById('reset-password')
    const p2 = document.getElementById('reset-confirm-password')
    await act(async () => {
      Object.getOwnPropertyDescriptor(p1.constructor.prototype, 'value').set.call(p1, 'new-secure-password-2026')
      p1.dispatchEvent(new Event('input', { bubbles: true }))
      Object.getOwnPropertyDescriptor(p2.constructor.prototype, 'value').set.call(p2, 'new-secure-password-2026')
      p2.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      resetHost.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
    expect(api.resetPassword).toHaveBeenCalledWith({ token: validToken, password: 'new-secure-password-2026' })
    expect(resetHost.querySelector('[role="status"]').textContent).toContain('updated')

    const verifyHost = await renderRoute(`/verify-email?token=${validToken}`, <VerifyEmailPage />)
    const btn = verifyHost.querySelector('button')
    await act(async () => btn.click())
    expect(api.confirmEmailVerification).toHaveBeenCalledWith(validToken)
    expect(verifyHost.querySelector('[role="status"]').textContent).toContain('verified')
  })
})
