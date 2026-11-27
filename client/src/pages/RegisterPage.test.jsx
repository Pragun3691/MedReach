// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { RegisterPage } from './RegisterPage.jsx'

const api = vi.hoisted(() => ({
  listSpecializations: vi.fn(),
  registerPatientAccount: vi.fn(),
  registerDoctorAccount: vi.fn(),
}))
vi.mock('../lib/api.js', () => api)
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const password = 'secure-password-123'
const account = { fullName: 'Priya Sharma', email: 'priya@example.com', password, confirmPassword: password }
const credentials = { registrationNumber: 'TEST-REG-2026', issuingAuthority: 'Test Medical Council' }
const roots = []
let frames

function LoginDestination() {
  return <p data-testid="login-dest">{useLocation().search}</p>
}

async function renderPage(role = 'patient', query = '') {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  roots.push(root)
  await act(async () => root.render(
    <LanguageProvider>
      <MemoryRouter initialEntries={[`/register?role=${role}${query}`]}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/login" element={<LoginDestination />} />
        </Routes>
      </MemoryRouter>
    </LanguageProvider>,
  ))
  return host
}

const field = name => document.getElementById(`register-${name}`)
const error = name => document.getElementById(`register-${name}-error`)

async function input(name, value) {
  await act(async () => {
    const target = field(name)
    Object.getOwnPropertyDescriptor(target.constructor.prototype, 'value').set.call(target, value)
    target.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function blur(name) {
  await act(async () => field(name).dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
}

async function click(target) {
  await act(async () => target.click())
}

async function flushFrames() {
  await act(async () => {
    for (const callback of frames.splice(0)) callback()
  })
}

async function clickNext(host) {
  const btn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Next') || b.textContent.includes('आगे'))
  await click(btn)
  await flushFrames()
}

async function clickBack(host) {
  const btn = [...host.querySelectorAll('button')].find(b => b.textContent.includes('Back') || b.textContent.includes('पीछे'))
  await click(btn)
  await flushFrames()
}

async function submit(host) {
  await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
  await flushFrames()
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  frames = []
  vi.stubGlobal('requestAnimationFrame', callback => { frames.push(callback); return frames.length })
  api.listSpecializations.mockResolvedValue({ items: [{ id: 1, name: 'Cardiology' }, { id: 2, name: 'General medicine' }] })
  api.registerPatientAccount.mockResolvedValue({})
  api.registerDoctorAccount.mockResolvedValue({})
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('Multi-step Patient & Doctor registration', () => {
  it.each(['patient', 'doctor'])('starts %s Step 1 without errors, labels every input, and prevents empty advance', async role => {
    const host = await renderPage(role)
    expect(host.querySelector('[aria-invalid="true"]')).toBeNull()
    expect(host.querySelector('.form-field-error')).toBeNull()
    for (const control of host.querySelectorAll('input')) {
      expect(control.labels.length).toBe(1)
      expect(control.tabIndex).toBe(0)
    }
    expect(field('password').getAttribute('aria-describedby')).toBe('register-password-hint')

    await clickNext(host)
    expect(host.querySelectorAll('.form-field-error')).toHaveLength(3)
    expect(document.activeElement).toBe(field('fullName'))
  })

  it('rechecks password confirmation on change and toggles password visibility', async () => {
    const host = await renderPage('patient')
    await input('password', password)
    await input('confirmPassword', password)
    await blur('confirmPassword')
    await input('password', 'another-secure-password')
    expect(error('confirmPassword').textContent).toContain('match')
    await input('confirmPassword', 'another-secure-password')
    expect(error('confirmPassword')).toBeNull()

    const toggle = host.querySelector('button[aria-label="Show password"]')
    expect(toggle.type).toBe('button')
    await click(toggle)
    expect(field('password').type).toBe('text')
    await click(toggle)
    expect(field('password').type).toBe('password')
  })

  it('completes 5-step patient registration without requiring optional health info, preserves fields, and blocks duplicate submit', async () => {
    let resolveRegister
    api.registerPatientAccount.mockImplementation(() => new Promise(resolve => { resolveRegister = resolve }))

    const host = await renderPage('patient', '&returnTo=%2Fdoctors%2F5%3Fdate%3D2026-12-01%26slot%3D9')
    expect(host.textContent).toContain('Step 1 of 5')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)

    expect(host.textContent).toContain('Step 2 of 5')
    expect(host.textContent).toContain('Email & mobile verification readiness')
    await input('email', 'invalid')
    await blur('email')
    expect(error('email')).not.toBeNull()
    await input('email', account.email)
    await clickNext(host)

    expect(host.textContent).toContain('Step 3 of 5')
    await input('city', 'Pune')
    await clickNext(host)

    expect(host.textContent).toContain('Step 4 of 5')
    expect(host.textContent).toContain('not required to create your account')
    await clickBack(host)
    expect(field('city').value).toBe('Pune')
    await clickNext(host)
    await clickNext(host)

    expect(host.textContent).toContain('Step 5 of 5')
    expect(host.textContent).toContain(account.fullName)
    expect(host.textContent).toContain(account.email)
    expect(host.textContent).not.toContain(account.password)

    await submit(host)
    await submit(host)
    expect(api.registerPatientAccount).toHaveBeenCalledTimes(1)
    expect(api.registerPatientAccount).toHaveBeenCalledWith({
      fullName: account.fullName,
      email: account.email,
      password: account.password,
      city: 'Pune',
    })
    expect(JSON.stringify(window.localStorage)).not.toContain(account.password)
    expect(JSON.stringify(window.localStorage)).not.toContain('Pune')

    await act(async () => {
      resolveRegister({})
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('registered=patient')
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('returnTo=%2Fdoctors%2F5')
  })

  it('completes 7-step doctor registration, enforces qualification/credentials, and recovers to error steps', async () => {
    api.registerDoctorAccount
      .mockRejectedValueOnce({ code: 'CREDENTIALS_IN_USE' })
      .mockResolvedValueOnce({})

    const host = await renderPage('doctor')
    expect(host.textContent).toContain('Step 1 of 7')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)

    expect(host.textContent).toContain('Step 2 of 7')
    await input('email', account.email)
    await clickNext(host)

    expect(host.textContent).toContain('Step 3 of 7')
    await clickNext(host)
    expect(error('qualification')).not.toBeNull()
    expect(error('experienceYears')).not.toBeNull()
    expect(error('specializationIds')).not.toBeNull()

    await input('qualification', 'MBBS, MD')
    await input('experienceYears', '8')
    await click(field('specializationIds').querySelector('input[type="checkbox"]'))
    await clickNext(host)

    expect(host.textContent).toContain('Step 4 of 7')
    await clickNext(host)
    expect(error('registrationNumber')).not.toBeNull()
    expect(error('issuingAuthority')).not.toBeNull()
    await input('registrationNumber', credentials.registrationNumber)
    await input('issuingAuthority', credentials.issuingAuthority)
    await clickNext(host)

    expect(host.textContent).toContain('Step 5 of 7')
    expect(host.textContent).toContain('Supporting credential documents')
    await clickNext(host)

    expect(host.textContent).toContain('Step 6 of 7')
    await input('clinicName', 'Care Clinic')
    await input('defaultFee', '600')
    await clickNext(host)

    expect(host.textContent).toContain('Step 7 of 7')
    expect(host.textContent).toContain('Care Clinic')
    await submit(host)
    expect(host.textContent).toContain('Step 4 of 7')
    expect(document.activeElement).toBe(field('registrationNumber'))

    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)

    expect(api.registerDoctorAccount).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('registered=doctor')
  })

  it('returns duplicate email errors to Step 2 and supports Hindi labels', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    api.registerPatientAccount.mockRejectedValueOnce({ code: 'EMAIL_IN_USE' })

    const host = await renderPage('patient')
    expect(host.textContent).toContain('चरण 1 / 5')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)

    await input('email', account.email)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)

    expect(host.textContent).toContain('चरण 2 / 5')
    expect(document.activeElement).toBe(field('email'))
    expect(error('email')).not.toBeNull()
  })
})
