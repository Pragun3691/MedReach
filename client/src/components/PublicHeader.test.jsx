// @vitest-environment jsdom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PublicHeader } from './PublicHeader.jsx'
import { LanguageProvider } from '../context/LanguageProvider.jsx'
import { MarketplaceCartProvider } from '../context/MarketplaceCartProvider.jsx'

const auth = vi.hoisted(() => ({ value: null }))
const api = vi.hoisted(() => ({ listNotifications: vi.fn() }))
vi.mock('../hooks/useAuth.js', () => ({ useAuth: () => auth.value }))
vi.mock('../lib/api.js', () => api)

globalThis.IS_REACT_ACT_ENVIRONMENT = true

async function renderHeader(user, entry = '/') {
  auth.value = { status: user ? 'authenticated' : 'anonymous', currentUser: user, logout: vi.fn() }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<LanguageProvider><MemoryRouter initialEntries={[entry]}><MarketplaceCartProvider><PublicHeader editorial /></MarketplaceCartProvider></MemoryRouter></LanguageProvider>)
    await Promise.resolve()
  })
  return { host, root }
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  api.listNotifications.mockResolvedValue({ unreadCount: 0 })
})
afterEach(() => document.body.replaceChildren())

describe('PublicHeader role-aware navigation', () => {
  it.each(['/admin/medicine-orders', '/admin/medicine-orders/9007199254740993'])('provides localized Admin order navigation on %s', async path => {
    const { host, root } = await renderHeader({ id: 3, fullName: 'Fictional Admin', role: 'admin' }, path)
    expect(host.querySelectorAll('a[href="/medicines"]')).toHaveLength(1)
    expect(host.querySelector('a[href="/admin/medicine-orders"],a[href="/admin/medicines"]')).toBeNull()
    expect(host.querySelector('a[href="/cart"], a[href="/orders"]')).toBeNull()
    await act(async () => host.querySelector('button[lang=hi]').click())
    expect(host.textContent).toContain('दवाइयाँ'); expect(host.textContent).toContain('लॉग आउट')
    await act(async () => root.unmount())
  })
  it('provides inventory navigation and Hindi header controls on the implemented Admin marketplace route', async () => {
    const { host, root } = await renderHeader({ id: 3, fullName: 'Fictional Admin', role: 'admin' }, '/admin/medicines')
    expect(host.querySelectorAll('a[href="/medicines"]')).toHaveLength(1)
    expect(host.querySelector('a[href="/admin/medicines"]')).toBeNull()
    expect(host.querySelector('a[href="/admin/orders"]')).toBeNull()
    await act(async () => host.querySelector('button[lang=hi]').click())
    expect(host.textContent).toContain('दवाइयाँ')
    expect(host.textContent).toContain('डॉक्टर सत्यापन')
    expect(host.textContent).toContain('लॉग आउट')
    await act(async () => root.unmount())
  })
  it.each(['patient', 'doctor'])('does not show inventory navigation to %s', async role => {
    const { host, root } = await renderHeader({ id: 3, fullName: 'Fictional User', role }, '/medicines')
    expect(host.querySelector('a[href="/admin/medicines"]')).toBeNull()
    expect(host.querySelector('a[href="/admin/medicine-orders"]')).toBeNull()
    await act(async () => root.unmount())
  })
  it.each(['doctor','admin'])('supports Hindi language switching on marketplace pages for %s', async role => {
    const {host,root}=await renderHeader({id:3,fullName:'Demo User',role},'/medicines')
    expect(host.querySelector('a[href="/medicines"]')).not.toBeNull()
    expect(host.querySelector('a[href="/cart"]')).toBeNull()
    await act(async()=>host.querySelector('button[lang=hi]').click())
    expect(host.textContent).toContain('दवाइयाँ')
    expect(host.textContent).not.toContain('Cart:')
    await act(async()=>root.unmount())
  })
  it('groups Patient purchasing navigation behind a single Medicines entry in each responsive header', async()=>{
    localStorage.setItem('medreach.marketplace.cart.1',JSON.stringify([{medicineId:'12',quantity:3}]))
    const {host,root}=await renderHeader({id:1,fullName:'Demo Patient',role:'patient'},'/medicines')
    expect(host.querySelectorAll('a[href="/medicines"]')).toHaveLength(1)
    expect(host.querySelector('a[href="/cart"],a[href="/orders"]')).toBeNull()
    expect(host.querySelector('[aria-label="Cart: 3 units"]')).toBeNull()
    await act(async()=>root.unmount())
  })
  it('keeps doctor navigation focused on appointments, notifications, identity, and logout', async () => {
    const { host, root } = await renderHeader({ id: 3, fullName: 'Dr. Rohan Mehta', role: 'doctor' })
    expect(host.querySelectorAll('a[href="/doctors"]')).toHaveLength(0)
    expect(host.querySelector('a.brand-slot')?.getAttribute('href')).toBe('/doctor/appointments')
    expect(host.querySelectorAll('nav a[href="/doctor/appointments"]')).toHaveLength(1)
    expect(host.querySelectorAll('a[href="/doctor/profile"]')).toHaveLength(1)
    expect(host.querySelector('a[href="/notifications"]')).not.toBeNull()
    expect(host.textContent).toContain('Rohan')
    expect([...host.querySelectorAll('button')].some(button => button.textContent === 'Logout')).toBe(true)
    await act(async () => root.unmount())
  })

  it('hides Find Doctors from admin navigation and routes logo to Doctor Verification with Refunds link', async () => {
    const { host, root } = await renderHeader({ id: 40, fullName: 'Local Admin', role: 'admin' })
    expect(host.querySelectorAll('a[href="/doctors"]')).toHaveLength(0)
    expect(host.querySelector('a.brand-slot')?.getAttribute('href')).toBe('/admin/doctor-verifications')
    expect(host.querySelectorAll('nav a[href="/admin/doctor-verifications"]')).toHaveLength(1)
    expect(host.querySelectorAll('a[href="/admin/refunds"]')).toHaveLength(1)
    expect(host.textContent).toContain('Doctor Verification')
    expect(host.textContent).toContain('Refunds')
    await act(async () => root.unmount())
  })

  it('preserves Find Doctors navigation for a patient', async () => {
    const { host, root } = await renderHeader({ id: 1, fullName: 'Ananya Rao', role: 'patient' })
    expect(host.querySelector('a.brand-slot')?.getAttribute('href')).toBe('/')
    expect(host.querySelectorAll('a[href="/doctors"]')).toHaveLength(1)
    expect(host.querySelectorAll('a[href="/appointments"]')).toHaveLength(1)
    const nav=host.querySelector('nav[aria-label="Primary navigation"]')
    expect([...nav.querySelectorAll('a')].map(a=>a.getAttribute('href'))).toEqual(['/doctors','/appointments','/medicines','/health-hub','/notifications','/profile'])
    expect([...nav.children].findIndex(el=>el.getAttribute('role')==='group')).toBeGreaterThan([...nav.children].findIndex(el=>el.getAttribute('href')==='/notifications'))
    await act(async () => root.unmount())
  })

  it('shows an accessible persisted selector for public users and switches header text', async () => {
    const { host, root } = await renderHeader(null)
    const group = host.querySelector('[role="group"]')
    const hindi = group.querySelector('button[lang="hi"]')
    expect(group.getAttribute('aria-label')).toBe('Language')
    expect(hindi.getAttribute('aria-pressed')).toBe('false')
    await act(async () => hindi.click())
    expect(hindi.getAttribute('aria-pressed')).toBe('true')
    expect(host.textContent).toContain('डॉक्टर खोजें')
    expect(window.localStorage.getItem('medreach.language')).toBe('hi')
    await act(async () => root.unmount())
  })

  it.each(['doctor', 'admin'])('shows language selector for %s header controls and translates navigation', async role => {
    window.localStorage.setItem('medreach.language', 'hi')
    const { host, root } = await renderHeader({ id: 3, fullName: 'Dr. Rohan Mehta', role })
    expect(host.querySelectorAll('[role="group"]').length).toBeGreaterThan(0)
    expect(host.textContent).toContain('लॉग आउट')
    await act(async () => root.unmount())
  })
})
