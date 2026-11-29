// @vitest-environment jsdom
import { act, useContext, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AuthProvider } from './AuthProvider.jsx'
import { AuthContext } from './auth-context.js'
import { MarketplaceCartProvider } from './MarketplaceCartProvider.jsx'
import { useMarketplaceCart } from '../hooks/useMarketplaceCart.js'

const api = vi.hoisted(() => ({ getCurrentUser: vi.fn(), login: vi.fn(), logout: vi.fn() }))
vi.mock('../lib/api.js', () => api)
globalThis.IS_REACT_ACT_ENVIRONMENT = true
let root, host, auth
const user = id => ({ id, role: 'patient', fullName: 'Synthetic Patient' })
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
function Probe() {
  const value = useContext(AuthContext)
  useEffect(() => { auth = value }, [value])
  const cart = useMarketplaceCart()
  return <output>{value.status}:{value.currentUser?.id ?? '-'}:{cart.count}</output>
}
async function mount() {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host)
  await act(async () => root.render(<AuthProvider><MarketplaceCartProvider><Probe /></MarketplaceCartProvider></AuthProvider>))
}
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); api.getCurrentUser.mockResolvedValue({ user: user('1') }) })
afterEach(async () => { if(root)await act(async () => root.unmount()); root=null; document.body.replaceChildren() })

it('clears stale account UI on a cross-tab change and mounts only the new account cart', async () => {
  localStorage.setItem('medreach.marketplace.cart.1', '[{"medicineId":"1","quantity":3}]')
  localStorage.setItem('medreach.marketplace.cart.2', '[{"medicineId":"2","quantity":7}]')
  await mount(); expect(host.textContent).toBe('authenticated:1:3')
  const next = deferred(); api.getCurrentUser.mockReturnValueOnce(next.promise)
  await act(async () => window.dispatchEvent(new StorageEvent('storage', { key: 'medreach.auth.changed', newValue: 'notification-only' })))
  expect(host.textContent).toBe('loading:-:0')
  await act(async () => next.resolve({ user: user('2') }))
  expect(host.textContent).toBe('authenticated:2:7')
  expect(JSON.parse(localStorage.getItem('medreach.marketplace.cart.1'))[0].quantity).toBe(3)
})

it('does not let a slow initial lookup overwrite a later login', async () => {
  const old = deferred(); api.getCurrentUser.mockReturnValueOnce(old.promise)
  api.login.mockResolvedValue({ user: user('9007199254740993') })
  await mount(); await act(async () => auth.login({}))
  await act(async () => old.resolve({ user: user('9007199254740992') }))
  expect(host.textContent).toBe('authenticated:9007199254740993:0')
  const notification = localStorage.getItem('medreach.auth.changed')
  expect(notification).toBeTruthy(); expect(notification).not.toContain('9007199254740993')
})

it('refreshes on focus and clears an expired session without altering the saved cart', async () => {
  await mount()
  api.getCurrentUser.mockRejectedValueOnce({ status: 401 })
  await act(async () => window.dispatchEvent(new Event('focus')))
  expect(host.textContent).toBe('anonymous:-:0')
})

it('ignores older identity responses after an invalid-session refresh', async () => {
  const stale = deferred(); api.getCurrentUser.mockReturnValueOnce(stale.promise)
  await mount(); api.getCurrentUser.mockResolvedValueOnce({ user: user('2') })
  await act(async () => window.dispatchEvent(new Event('medreach:session-invalid')))
  await act(async () => stale.resolve({ user: user('1') }))
  expect(host.textContent).toBe('authenticated:2:0')
})

it('broadcasts logout without persisting a user, session token or credential', async () => {
  await mount(); api.logout.mockResolvedValue({})
  await act(async () => auth.logout())
  expect(host.textContent).toBe('anonymous:-:0')
  expect(localStorage.length).toBe(1)
  expect(localStorage.getItem('medreach.auth.changed')).toMatch(/^[a-f0-9-]{36}$/)
})
