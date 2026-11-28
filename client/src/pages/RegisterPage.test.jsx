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
  getGoogleAuthConfig: vi.fn(),
  signInWithGoogle: vi.fn(),
}))
vi.mock('../lib/api.js', () => api)
vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => ({ refresh: vi.fn() }) }))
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

async function advanceDoctorToStep3(host) {
  await input('fullName', account.fullName)
  await input('password', account.password)
  await input('confirmPassword', account.confirmPassword)
  await clickNext(host)
  await input('email', account.email)
  await clickNext(host)
}

async function completeDoctorToReview(host) {
  await advanceDoctorToStep3(host)
  await input('qualification', 'MBBS, MD')
  await input('experienceYears', '8')
  const boxes = [...field('specializationIds').querySelectorAll('input[type="checkbox"]')]
  await click(boxes[0])
  await clickNext(host)
  await input('registrationNumber', credentials.registrationNumber)
  await input('issuingAuthority', credentials.issuingAuthority)
  await clickNext(host)
  await clickNext(host)
  await clickNext(host)
}

beforeEach(() => {
  vi.resetAllMocks()
  window.localStorage.clear()
  frames = []
  vi.stubGlobal('requestAnimationFrame', callback => { frames.push(callback); return frames.length })
  api.listSpecializations.mockResolvedValue({
    items: [
      { id: 1, name: 'General Medicine' },
      { id: 2, name: 'Cardiology' },
    ],
  })
  api.registerPatientAccount.mockResolvedValue({})
  api.registerDoctorAccount.mockResolvedValue({})
})

afterEach(async () => {
  await act(async () => { for (const root of roots.splice(0)) root.unmount() })
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

describe('Multi-step Patient & Doctor registration regression suite', () => {
  it.each(['patient', 'doctor'])('starts %s Step 1 without errors, labels every input, and focuses first invalid field on empty advance', async role => {
    const host = await renderPage(role)
    expect(host.querySelector('[aria-invalid="true"]')).toBeNull()
    expect(host.querySelector('.form-field-error')).toBeNull()
    expect(host.querySelector('[role="alert"]')).toBeNull()
    for (const control of host.querySelectorAll('input')) {
      expect(control.labels.length).toBe(1)
      expect(control.tabIndex).toBe(0)
    }
    expect(field('password').getAttribute('aria-describedby')).toBe('register-password-hint')

    await clickNext(host)
    expect(host.querySelectorAll('.form-field-error')).toHaveLength(3)
    expect(document.activeElement).toBe(field('fullName'))
  })

  it.each(['patient', 'doctor'])('validates only visited fields on blur and revalidates corrections for %s', async role => {
    const host = await renderPage(role)
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)

    await input('email', 'invalid')
    expect(error('email')).toBeNull()
    await blur('email')
    expect(error('email').textContent).toContain('valid email')
    expect(field('email').getAttribute('aria-invalid')).toBe('true')
    await input('email', 'still-invalid')
    expect(error('email')).not.toBeNull()
    await input('email', account.email)
    expect(error('email')).toBeNull()
    expect(field('email').getAttribute('aria-invalid')).toBe('false')
    expect(host.textContent).not.toContain('Please fix the following')
  })

  it('rechecks password confirmation on change and preserves visibility toggles', async () => {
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
    expect(toggle.getAttribute('aria-label')).toBe('Hide password')
    await click(toggle)
    expect(field('password').type).toBe('password')
    await blur('password')
    await input('password', 'short')
    expect(error('password').textContent).toContain('12')
    await input('password', 'x'.repeat(129))
    expect(error('password').textContent).toContain('128')
  })

  it('displays actual specialization names (not "en" or "hi") in Step 3 and Step 7 review and submits selected IDs', async () => {
    const host = await renderPage('doctor')
    await advanceDoctorToStep3(host)

    const labelsText = [...field('specializationIds').querySelectorAll('label')].map(el => el.textContent)
    expect(labelsText).toEqual(['General Medicine', 'Cardiology'])
    expect(labelsText).not.toContain('en')

    await input('qualification', 'MBBS, MD')
    await input('experienceYears', '8')
    const boxes = [...field('specializationIds').querySelectorAll('input[type="checkbox"]')]
    await click(boxes[0])
    await click(boxes[1])
    await clickNext(host)
    await input('registrationNumber', credentials.registrationNumber)
    await input('issuingAuthority', credentials.issuingAuthority)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)

    expect(host.textContent).toContain('General Medicine, Cardiology')
    await submit(host)
    expect(api.registerDoctorAccount).toHaveBeenCalledWith(expect.objectContaining({
      specializationIds: [1, 2],
    }))
  })

  it('renders Hindi specialization names instead of "hi" when language is hi', async () => {
    window.localStorage.setItem('medreach.language', 'hi')
    const host = await renderPage('doctor')
    await advanceDoctorToStep3(host)

    const labelsText = [...field('specializationIds').querySelectorAll('label')].map(el => el.textContent)
    expect(labelsText).toEqual(['जनरल मेडिसिन', 'दिल के रोग'])
    expect(labelsText).not.toContain('hi')
  })

  it('validates specializations when keyboard focus leaves the fieldset without interrupting movement inside it', async () => {
    const host = await renderPage('doctor')
    await advanceDoctorToStep3(host)

    const fieldset = field('specializationIds')
    const boxes = [...fieldset.querySelectorAll('input[type="checkbox"]')]
    await act(async () => {
      boxes[0].dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: boxes[1] }))
    })
    expect(error('specializationIds')).toBeNull()

    await act(async () => {
      boxes[1].dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }))
    })
    expect(error('specializationIds')).not.toBeNull()

    await click(boxes[0])
    expect(error('specializationIds')).toBeNull()
  })

  it('validates Step 3 and Step 4 doctor fields and blocks invalid values until corrected', async () => {
    const host = await renderPage('doctor')
    await advanceDoctorToStep3(host)

    await input('qualification', 'M')
    await input('experienceYears', '1.5')
    await clickNext(host)
    expect(document.activeElement).toBe(field('qualification'))
    expect(error('experienceYears').textContent).toContain('0 to 80')

    await input('qualification', 'MBBS')
    await input('experienceYears', '81')
    expect(error('experienceYears')).not.toBeNull()
    await input('experienceYears', '5')
    await click(field('specializationIds').querySelector('input[type="checkbox"]'))
    await clickNext(host)

    expect(host.textContent).toContain('Step 4 of 7')
    await clickNext(host)
    expect(document.activeElement).toBe(field('registrationNumber'))
    expect(error('registrationNumber')).not.toBeNull()
    expect(error('issuingAuthority')).not.toBeNull()
    await input('registrationNumber', 'x'.repeat(101))
    expect(error('registrationNumber')).not.toBeNull()
    await input('registrationNumber', credentials.registrationNumber)
    await input('issuingAuthority', credentials.issuingAuthority)
    await clickNext(host)
    expect(host.textContent).toContain('Step 5 of 7')
  })

  it('completes 5-step patient registration without optional health info, preserves fields, blocks duplicate submit, and preserves returnTo', async () => {
    let resolveRegister
    api.registerPatientAccount.mockImplementation(() => new Promise(resolve => { resolveRegister = resolve }))

    const host = await renderPage('patient', '&returnTo=%2Fdoctors%2F5%3Fdate%3D2026-12-01%26slot%3D9')
    expect(host.textContent).toContain('Step 1 of 5')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)

    await input('email', account.email)
    await clickNext(host)
    await input('city', 'Pune')
    await clickNext(host)

    expect(host.textContent).toContain('not required to create your account')
    await clickBack(host)
    expect(field('city').value).toBe('Pune')
    await clickNext(host)
    await clickNext(host)

    expect(host.textContent).toContain('Step 5 of 5')
    expect(host.textContent).not.toContain(account.password)

    await submit(host)
    await submit(host)
    expect(api.registerPatientAccount).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(window.localStorage)).not.toContain(account.password)
    expect(JSON.stringify(window.localStorage)).not.toContain('Pune')

    await act(async () => {
      resolveRegister({})
      await Promise.resolve()
    })
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('registered=patient')
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('returnTo=%2Fdoctors%2F5')
  })

  it('strips patient-only returnTo=/profile on doctor registration', async () => {
    const host = await renderPage('doctor', '&returnTo=%2Fprofile')
    await completeDoctorToReview(host)
    await submit(host)

    const dest = host.querySelector('[data-testid="login-dest"]').textContent
    expect(dest).toContain('registered=doctor')
    expect(dest).not.toContain('returnTo=%2Fprofile')
  })

  it('distinguishes uncertain network/ECONNRESET failures from confirmed errors and preserves inputs for retry', async () => {
    api.registerPatientAccount
      .mockRejectedValueOnce(Object.assign(new Error('Connection interrupted'), { code: 'NETWORK_ERROR', uncertainOutcome: true }))
      .mockResolvedValueOnce({})

    const host = await renderPage('patient')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)
    await input('email', account.email)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)

    await submit(host)
    const alert = host.querySelector('[role="alert"]')
    expect(alert.textContent).toContain('connection was interrupted')
    expect(alert.textContent).toContain('may already exist')
    expect(host.querySelector('[data-testid="login-dest"]')).toBeNull()

    await submit(host)
    expect(api.registerPatientAccount).toHaveBeenCalledTimes(2)
    expect(host.querySelector('[data-testid="login-dest"]').textContent).toContain('registered=patient')
  })

  it('handles EMAIL_IN_USE, CREDENTIALS_IN_USE, INVALID_SPECIALIZATION, RATE_LIMIT_EXCEEDED, and VALIDATION_ERROR by returning to the right step', async () => {
    api.registerDoctorAccount
      .mockRejectedValueOnce({ code: 'EMAIL_IN_USE' })
      .mockRejectedValueOnce({ code: 'CREDENTIALS_IN_USE' })
      .mockRejectedValueOnce({ code: 'INVALID_SPECIALIZATION' })
      .mockRejectedValueOnce({ code: 'RATE_LIMIT_EXCEEDED', status: 429 })
      .mockRejectedValueOnce({ code: 'VALIDATION_ERROR', details: [{ field: 'clinicName', message: 'Clinic name is invalid' }] })

    const host = await renderPage('doctor')
    await completeDoctorToReview(host)

    await submit(host)
    expect(host.textContent).toContain('Step 2 of 7')
    expect(document.activeElement).toBe(field('email'))

    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)
    expect(host.textContent).toContain('Step 4 of 7')
    expect(document.activeElement).toBe(field('registrationNumber'))

    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)
    expect(host.textContent).toContain('Step 3 of 7')
    expect(error('specializationIds').textContent).toContain('no longer available')

    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)
    expect(host.querySelector('[role="alert"]').textContent).toContain('Too many attempts')

    await submit(host)
    expect(host.textContent).toContain('Step 6 of 7')
    expect(error('clinicName').textContent).toContain('Clinic name is invalid')
  })

  it('keeps entered inputs, validation errors, and API feedback isolated when switching registration roles', async () => {
    api.registerPatientAccount.mockRejectedValueOnce({ code: 'RATE_LIMIT_EXCEEDED', status: 429 })

    const host = await renderPage('patient')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)
    await input('email', account.email)
    await clickNext(host)
    await clickNext(host)
    await clickNext(host)
    await submit(host)

    expect(host.querySelector('[role="alert"]').textContent).toContain('Too many attempts')

    const doctorTab = [...host.querySelectorAll('[role="tab"], a')].find(el => el.getAttribute('href')?.includes('role=doctor'))
    await click(doctorTab)

    expect(host.textContent).toContain('Step 1 of 7')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(field('fullName').value).toBe('')
    expect(error('fullName')).toBeNull()
    expect(error('password')).toBeNull()

    await clickNext(host)
    expect(error('fullName')).not.toBeNull()

    const patientTab = [...host.querySelectorAll('[role="tab"], a')].find(el => el.getAttribute('href')?.includes('role=patient'))
    await click(patientTab)

    expect(host.textContent).toContain('Step 5 of 5')
    expect(host.querySelector('[role="alert"]').textContent).toContain('Too many attempts')
  })

  it('allows revisiting completed steps directly from step indicator buttons without losing inputs', async () => {
    const host = await renderPage('patient')
    await input('fullName', account.fullName)
    await input('password', account.password)
    await input('confirmPassword', account.confirmPassword)
    await clickNext(host)
    await input('email', account.email)
    await clickNext(host)

    expect(host.textContent).toContain('Step 3 of 5')
    const step1Button = [...host.querySelectorAll('ol button')].find(btn => btn.textContent.includes('1.'))
    expect(step1Button).not.toBeUndefined()
    await click(step1Button)

    expect(host.textContent).toContain('Step 1 of 5')
    expect(field('fullName').value).toBe(account.fullName)
    await clickNext(host)
    expect(field('email').value).toBe(account.email)
  })

  it('shows Google sign-in on Patient Step 1 only when enabled and hides it for Doctor registration', async () => {
    api.getGoogleAuthConfig.mockResolvedValue({
      enabled: true,
      clientId: 'test-google-client-id',
      nonce: 'nonce-reg',
    })
    const host = await renderPage('patient')
    await act(async () => { await Promise.resolve() })
    expect(host.querySelector('[data-testid="google-signin-container"]')).not.toBeNull()

    const doctorTab = [...host.querySelectorAll('[role="tab"], a')].find(el => el.getAttribute('href')?.includes('role=doctor'))
    await click(doctorTab)
    expect(host.querySelector('[data-testid="google-signin-container"]')).toBeNull()
  })

  it('supports Hindi labels and error messages on patient registration', async () => {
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
