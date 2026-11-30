// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Link, MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { AuthContext } from '../context/auth-context.js'
import { LanguageProvider } from '../context/LanguageProvider.jsx'

const api = vi.hoisted(() => ({ listAdminMedicineOrders: vi.fn(), getAdminMedicineOrder: vi.fn(), transitionAdminMedicineOrder: vi.fn(), cancelAdminMedicineOrder: vi.fn(), getMedicine: vi.fn(), getAppointmentConsultation: vi.fn() }))
vi.mock('../lib/api.js', async original => ({ ...await original(), listMedicinePayments:vi.fn().mockResolvedValue({payments:[]}), ...api }))
vi.mock('../components/PublicHeader.jsx', () => ({ PublicHeader: () => null }))
vi.mock('../components/PublicFooter.jsx', () => ({ PublicFooter: () => null }))
globalThis.IS_REACT_ACT_ENVIRONMENT = true
const orderId = '9007199254740993'
const detailPath = `/admin/medicine-orders/${orderId}`
const statuses = ['placed', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled']
const base = { id: orderId, status: 'placed', buyer: { id: '9007199254740994', fullName: 'Fictional Buyer' }, totalAmount: '0.30', createdAt: '2030-01-01T00:00:00Z', simulated: true, canCancel: true,
  confirmedAt: null, processingAt: null, shippedAt: null, deliveredAt: null, cancelledAt: null, cancellationReason: null,
  items: [{ id: '3', medicineId: '4', medicineName: 'Historical Fictional Zora', medicineNameHi: 'ऐतिहासिक काल्पनिक ज़ोरा', manufacturer: 'Historical Labs', strength: 'Demo strength', dosageForm: 'syrup', sellingUnit: 'bottle', prescriptionClassification: 'otc', quantity: 3, unitPrice: '0.10', lineTotal: '0.30' }] }
function orderFor(status) {
  const index = statuses.indexOf(status)
  return { ...base, status, canCancel: ['placed', 'confirmed', 'processing'].includes(status),
    confirmedAt: index >= 1 && index < 5 ? '2030-01-01T01:00:00Z' : null,
    processingAt: index >= 2 && index < 5 ? '2030-01-01T02:00:00Z' : null,
    shippedAt: index >= 3 && index < 5 ? '2030-01-01T03:00:00Z' : null,
    deliveredAt: status === 'delivered' ? '2030-01-01T04:00:00Z' : null,
    cancelledAt: status === 'cancelled' ? '2030-01-01T05:00:00Z' : null,
    cancellationReason: status === 'cancelled' ? 'Fictional cancellation reason' : null }
}
let host, root, currentOrder, entry
async function mount(path = '/admin/medicine-orders', role = 'admin', id = '1') {
  entry = path
  if (!root) { host = document.createElement('div'); document.body.append(host); root = createRoot(host) }
  await act(async () => root.render(<LanguageProvider><AuthContext.Provider value={{ status: role === 'guest' ? 'anonymous' : 'authenticated', currentUser: role === 'guest' ? null : { id, role, fullName: 'Fictional Admin' }, login: vi.fn() }}><MemoryRouter initialEntries={[entry]}><Link to="/admin/medicine-orders/2">Other fixture order</Link><App /></MemoryRouter></AuthContext.Provider></LanguageProvider>))
}
const button = text => [...host.querySelectorAll('button')].find(node => node.textContent === text)
async function click(text) { await act(async () => button(text).click()) }
async function input(node, value) {
  await act(async () => {
    const prototype = node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(node, value)
    node.dispatchEvent(new Event(node.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function acknowledge() { await act(async () => host.querySelector('form input[type=checkbox]').click()) }
async function follow(path) { await act(async () => host.querySelector(`a[href="${path}"]`).click()) }
function deferred() { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
beforeEach(() => {
  localStorage.clear(); currentOrder = orderFor('placed')
  for (const mock of Object.values(api)) mock.mockReset()
  api.listAdminMedicineOrders.mockResolvedValue({ items: [base], total: 21, limit: 10, offset: 0 })
  api.getAdminMedicineOrder.mockImplementation(id => Promise.resolve({ order: { ...currentOrder, id } }))
  api.transitionAdminMedicineOrder.mockImplementation((id, status) => { currentOrder = { ...orderFor(status), id }; return Promise.resolve({ order: currentOrder }) })
  api.cancelAdminMedicineOrder.mockImplementation((id, reason) => { currentOrder = { ...orderFor('cancelled'), id, cancellationReason: reason }; return Promise.resolve({ order: currentOrder }) })
})
afterEach(async () => { if (root) await act(async () => root.unmount()); root = null; document.body.replaceChildren(); vi.restoreAllMocks() })

describe('Admin medicine order listing', () => {
  it.each(['/admin/medicine-orders', detailPath].flatMap(path => ['guest', 'patient', 'doctor'].map(role => [path, role])))('protects the actual App route %s from %s', async (path, role) => {
    await mount(path, role)
    expect(host.textContent).toContain(role === 'guest' ? 'Sign in' : 'Role-protected area')
    expect(api.listAdminMedicineOrders).not.toHaveBeenCalled(); expect(api.getAdminMedicineOrder).not.toHaveBeenCalled()
  })
  it('displays minimal buyers, historical summaries, exact totals and backend ordering', async () => {
    api.listAdminMedicineOrders.mockResolvedValue({ items: [{ ...base, id: '2', createdAt: '2030-01-02T00:00:00Z' }, base], total: 2 })
    await mount()
    const rows = [...host.querySelectorAll('ul[aria-label="Admin medicine orders"] > li')]
    expect(rows.map(row => row.querySelector('h2').textContent)).toEqual(['Medicine order #2', `Medicine order #${orderId}`])
    expect(host.textContent).toContain('Fictional Buyer'); expect(host.textContent).toContain('9007199254740994')
    expect(host.textContent).toContain('Historical Fictional Zora × 3 Bottle'); expect(host.textContent).toContain('₹0.30')
    expect(api.listAdminMedicineOrders.mock.calls[0][0]).toEqual({ status: '', offset: 0, limit: 10 })
    expect(host.querySelector(`a[href="${detailPath}"]`)).not.toBeNull()
  })
  it('handles loading, empty state and manual refresh', async () => {
    const pending = deferred(); api.listAdminMedicineOrders.mockReturnValueOnce(pending.promise)
    await mount(); expect(host.textContent).toContain('Loading orders')
    await act(async () => pending.resolve({ items: [], total: 0 }))
    expect(host.textContent).toContain('No medicine orders found')
    await click('Refresh orders'); expect(host.textContent).toContain('Historical Fictional Zora')
  })
  it.each(statuses)('requests the supported %s filter without inventing search or buyer filters', async status => {
    await mount(`/admin/medicine-orders?status=${status}&offset=20&q=ignored&patientId=99`)
    expect(api.listAdminMedicineOrders.mock.calls[0][0]).toEqual({ status, offset: 20, limit: 10 })
    expect(host.querySelector('input[type=search]')).toBeNull()
  })
  it('resets pagination when status changes and preserves the filter across pages', async () => {
    await mount('/admin/medicine-orders?status=placed&offset=20')
    await input(host.querySelector('select'), 'confirmed')
    expect(api.listAdminMedicineOrders.mock.lastCall[0]).toEqual({ status: 'confirmed', offset: 0, limit: 10 })
    await click('Next'); expect(api.listAdminMedicineOrders.mock.lastCall[0].offset).toBe(10)
    await click('Previous'); expect(api.listAdminMedicineOrders.mock.lastCall[0].offset).toBe(0)
  })
  it.each([['bad', '-1'], ['unknown', '1.5']])('sanitizes invalid filter %s and offset %s', async (status, offset) => {
    await mount(`/admin/medicine-orders?status=${status}&offset=${offset}`)
    expect(api.listAdminMedicineOrders.mock.calls[0][0]).toEqual({ status: '', offset: 0, limit: 10 })
  })
  it('shows a generic list error without exposing raw server details, then retries', async () => {
    api.listAdminMedicineOrders.mockRejectedValueOnce(new Error('private clinical detail'))
    await mount(); expect(host.textContent).toContain('Order information could not be loaded'); expect(host.textContent).not.toContain('private clinical detail')
    await click('Try again'); expect(host.textContent).toContain('Fictional Buyer')
  })
  it('ignores late list responses after refresh', async () => {
    const old = deferred(); api.listAdminMedicineOrders.mockReturnValueOnce(old.promise).mockResolvedValueOnce({ items: [{ ...base, buyer: { id: '7', fullName: 'Latest Fictional Buyer' } }], total: 1 })
    await mount(); await click('Refresh orders')
    await act(async () => old.resolve({ items: [{ ...base, buyer: { id: '8', fullName: 'Stale Fictional Buyer' } }], total: 1 }))
    expect(host.textContent).toContain('Latest Fictional Buyer'); expect(host.textContent).not.toContain('Stale Fictional Buyer')
  })
})

describe('Admin historical order details and privacy', () => {
  it('renders historical snapshots, quantities, units, prices and timeline without catalog substitution', async () => {
    currentOrder = orderFor('delivered')
    await mount(detailPath)
    for (const value of ['Historical Fictional Zora', 'Historical Labs', 'Demo strength', 'Syrup', 'Bottle', 'Quantity: 3', '₹0.10', '₹0.30', 'Fictional Buyer']) expect(host.textContent).toContain(value)
    expect(host.querySelectorAll('ol[aria-label="Simulated order progress"] li')).toHaveLength(5)
    expect(host.querySelector('time[datetime="2030-01-01T04:00:00Z"]')).not.toBeNull()
    expect(api.getMedicine).not.toHaveBeenCalled(); expect(api.getAppointmentConsultation).not.toHaveBeenCalled()
    expect(host.querySelector('a[href="/cart"], a[href="/orders"]')).toBeNull()
  })
  it('renders only buyer ID/name and order allowlisted fields even if extra response fields are supplied', async () => {
    currentOrder = { ...base, clinicalNotes: 'SECRET CLINICAL NOTE', prescriptions: [{ instructions: 'SECRET PRESCRIPTION' }], prescriptionAllocations: ['SECRET ALLOCATION'], checkoutPayloadHash: 'SECRET HASH', buyer: { ...base.buyer, email: 'SECRET EMAIL', phone: 'SECRET PHONE' } }
    await mount(detailPath)
    expect(host.textContent).toContain('Fictional Buyer')
    expect(host.textContent).not.toContain('SECRET')
    expect(api.getAppointmentConsultation).not.toHaveBeenCalled(); expect(api.getMedicine).not.toHaveBeenCalled()
  })
  it.each([[401, 'Your session expired'], [403, 'Admin access is required'], [404, 'not found or is unavailable']])('handles detail response %s without exposing actions or raw errors', async (status, text) => {
    api.getAdminMedicineOrder.mockRejectedValueOnce({ status, message: 'private data' })
    await mount(detailPath); expect(host.textContent).toContain(text); expect(host.textContent).not.toContain('private data')
    expect(button('Cancel order')).toBeUndefined(); expect(button('Advance to Confirmed')).toBeUndefined()
    await click('Try again'); expect(host.textContent).toContain('Historical Fictional Zora')
  })
  it('shows server cancellation information and no terminal actions', async () => {
    currentOrder = orderFor('cancelled'); await mount(detailPath)
    expect(host.textContent).toContain('Fictional cancellation reason')
    expect(host.querySelector('time[datetime="2030-01-01T05:00:00Z"]')).not.toBeNull()
    expect(button('Cancel order')).toBeUndefined()
    expect([...host.querySelectorAll('button')].some(node => node.textContent.startsWith('Advance to'))).toBe(false)
  })
  it('uses canonical IDs and ignores an old detail response after navigation', async () => {
    const old = deferred(); api.getAdminMedicineOrder.mockReturnValueOnce(old.promise)
    await mount(detailPath); expect(host.textContent).toContain('Loading order details')
    await follow('/admin/medicine-orders/2')
    await act(async () => old.resolve({ order: { ...base, buyer: { id: '9', fullName: 'Stale Buyer' } } }))
    expect(host.querySelector('h1').textContent).toBe('Medicine order #2'); expect(host.textContent).not.toContain('Stale Buyer')
    expect(api.getAdminMedicineOrder.mock.calls.map(call => call[0])).toEqual([orderId, '2'])
    expect(api.getAdminMedicineOrder.mock.calls[0][1].aborted).toBe(true)
  })
  it.each(['01', '9223372036854775808'])('rejects a noncanonical or overflowing route ID %s before fetching', async id => {
    await mount(`/admin/medicine-orders/${id}`)
    expect(host.textContent).toContain('not found or is unavailable')
    expect(api.getAdminMedicineOrder).not.toHaveBeenCalled()
  })
  it('does not render a different order returned by a malformed detail response', async () => {
    api.getAdminMedicineOrder.mockResolvedValueOnce({ order: { ...base, id: '2', buyer: { id: '9', fullName: 'Wrong Order Buyer' } } })
    await mount(detailPath)
    expect(host.textContent).toContain('Order information could not be loaded')
    expect(host.textContent).not.toContain('Wrong Order Buyer'); expect(button('Cancel order')).toBeUndefined()
  })
})

describe('Admin order actions', () => {
  it.each([['placed', 'confirmed', 'Confirmed'], ['confirmed', 'processing', 'Processing'], ['processing', 'shipped', 'Shipped'], ['shipped', 'delivered', 'Delivered']])('only offers %s → %s and requires explicit confirmation', async (from, to, label) => {
    currentOrder = orderFor(from); await mount(detailPath)
    expect([...host.querySelectorAll('button')].filter(node => node.textContent.startsWith('Advance to'))).toHaveLength(1)
    await click(`Advance to ${label}`)
    expect(document.activeElement).toBe(host.querySelector('form h2'))
    expect(button('Confirm status change').disabled).toBe(true)
    expect(api.transitionAdminMedicineOrder).not.toHaveBeenCalled()
    await acknowledge(); await click('Confirm status change')
    expect(api.transitionAdminMedicineOrder.mock.calls[0].slice(0, 2)).toEqual([orderId, to])
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain(`Simulated order status updated to ${label}`)
  })
  it.each(['delivered', 'cancelled', 'unknown', 'constructor'])('offers no invalid or terminal actions for %s', async status => {
    currentOrder = { ...orderFor(status), canCancel: true }; await mount(detailPath)
    if (!statuses.includes(status)) expect(host.textContent).toContain('Order information could not be loaded')
    expect(button('Cancel order')).toBeUndefined()
    expect([...host.querySelectorAll('button')].some(node => node.textContent.startsWith('Advance to'))).toBe(false)
  })
  it('requires the API cancellation flag as well as a permitted status', async () => {
    currentOrder = { ...base, canCancel: false }; await mount(detailPath)
    expect(button('Cancel order')).toBeUndefined()
  })
  it('never changes status optimistically and prevents duplicate submissions', async () => {
    const pending = deferred(); api.transitionAdminMedicineOrder.mockReturnValueOnce(pending.promise)
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge()
    const submit = button('Confirm status change')
    await act(async () => { submit.click(); submit.click() })
    expect(api.transitionAdminMedicineOrder).toHaveBeenCalledTimes(1)
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(1)
    expect(host.querySelector('ol li[aria-current=step]').textContent).toContain('Placed')
    currentOrder = orderFor('confirmed')
    await act(async () => pending.resolve({ order: currentOrder }))
    expect(host.querySelector('ol li[aria-current=step]').textContent).toContain('Confirmed')
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(2)
  })
  it.each(['placed', 'confirmed', 'processing'])('allows confirmed cancellation from %s with a required reason', async status => {
    currentOrder = orderFor(status)
    localStorage.setItem('medreach.marketplace.cart.7', JSON.stringify([{ medicineId: '4', quantity: 2 }]))
    await mount(detailPath); await click('Cancel order')
    expect(host.textContent).toContain('Cancellation is terminal')
    await input(host.querySelector('textarea'), 'Fictional fulfillment cancellation'); await acknowledge(); await click('Confirm cancellation')
    expect(api.cancelAdminMedicineOrder.mock.calls[0].slice(0, 2)).toEqual([orderId, 'Fictional fulfillment cancellation'])
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Simulated order cancelled'); expect(button('Cancel order')).toBeUndefined()
    expect(localStorage.getItem('medreach.marketplace.cart.7')).toBe(JSON.stringify([{ medicineId: '4', quantity: 2 }]))
    expect(api.getMedicine).not.toHaveBeenCalled(); expect(api.getAppointmentConsultation).not.toHaveBeenCalled()
  })
  it.each(['', '   ', 'x'.repeat(1001)])('rejects an empty or oversized cancellation reason', async reason => {
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), reason); await acknowledge(); await click('Confirm cancellation')
    expect(api.cancelAdminMedicineOrder).not.toHaveBeenCalled()
    expect(host.textContent).toContain('nonempty cancellation reason')
    expect(document.activeElement).toBe(host.querySelector('textarea'))
  })
  it('does not submit without the confirmation checkbox and allows cancelling the confirmation', async () => {
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Demo reason')
    await act(async () => host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })))
    expect(api.cancelAdminMedicineOrder).not.toHaveBeenCalled()
    await click('Keep order unchanged'); expect(host.querySelector('form')).toBeNull()
    await click('Cancel order'); expect(host.querySelector('textarea').value).toBe('Demo reason')
  })
  it('preserves the reason on recoverable CSRF failure and requires reconfirmation', async () => {
    api.cancelAdminMedicineOrder.mockRejectedValueOnce({ status: 403, code: 'CSRF_INVALID' })
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Preserve demo reason'); await acknowledge(); await click('Confirm cancellation')
    expect(host.textContent).toContain('session token expired'); expect(host.querySelector('textarea').value).toBe('Preserve demo reason')
    expect(button('Confirm cancellation').disabled).toBe(true)
    await acknowledge(); await click('Confirm cancellation')
    expect(api.cancelAdminMedicineOrder).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('Simulated order cancelled')
  })
  it('prevents duplicate cancellation submissions while awaiting server confirmation', async () => {
    const pending = deferred(); api.cancelAdminMedicineOrder.mockReturnValueOnce(pending.promise)
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Demo reason'); await acknowledge()
    const submit = button('Confirm cancellation')
    await act(async () => { submit.click(); submit.click() })
    expect(api.cancelAdminMedicineOrder).toHaveBeenCalledTimes(1)
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(1)
    currentOrder = orderFor('cancelled'); await act(async () => pending.resolve({ order: currentOrder }))
    expect(host.textContent).toContain('Simulated order cancelled'); expect(button('Cancel order')).toBeUndefined()
  })
  it('preserves the reason and never restores inventory locally after an overflow rejection', async () => {
    api.cancelAdminMedicineOrder.mockRejectedValueOnce({ status: 409, code: 'INVENTORY_OVERFLOW' })
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Demo reason'); await acknowledge(); await click('Confirm cancellation')
    expect(host.textContent).toContain('The order was not cancelled'); expect(host.querySelector('textarea').value).toBe('Demo reason')
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(1); expect(api.getMedicine).not.toHaveBeenCalled()
  })
  it('refreshes a concurrent state conflict without automatically resubmitting or retaining stale actions', async () => {
    api.transitionAdminMedicineOrder.mockImplementationOnce(() => { currentOrder = orderFor('processing'); return Promise.reject({ status: 409, code: 'MEDICINE_ORDER_STATE_CONFLICT' }) })
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    expect(host.textContent).toContain('order changed or this action is no longer allowed')
    expect(button('Advance to Confirmed')).toBeUndefined(); expect(button('Advance to Shipped')).toBeDefined()
    expect(host.querySelector('form')).toBeNull(); expect(api.transitionAdminMedicineOrder).toHaveBeenCalledTimes(1)
  })
  it('refreshes cancellation conflicts and keeps the reason for an explicitly confirmed retry', async () => {
    api.cancelAdminMedicineOrder.mockRejectedValueOnce({ status: 409, code: 'MEDICINE_ORDER_STATE_CONFLICT' })
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Retained after conflict'); await acknowledge(); await click('Confirm cancellation')
    expect(host.querySelector('form')).toBeNull()
    await click('Cancel order'); expect(host.querySelector('textarea').value).toBe('Retained after conflict')
    expect(button('Confirm cancellation').disabled).toBe(true); expect(api.cancelAdminMedicineOrder).toHaveBeenCalledTimes(1)
  })
  it('refreshes an ambiguous failure and requires a fresh explicit action based on server state', async () => {
    api.transitionAdminMedicineOrder.mockImplementationOnce(() => { currentOrder = orderFor('confirmed'); return Promise.reject(new TypeError('private network details')) })
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    expect(host.textContent).toContain('action may have succeeded'); expect(host.textContent).not.toContain('private network details')
    expect(button('Advance to Processing')).toBeDefined(); expect(api.transitionAdminMedicineOrder).toHaveBeenCalledTimes(1)
    expect(host.textContent).not.toContain('Simulated order status updated')
  })
  it('refreshes an ambiguous cancellation result to terminal server state without resubmitting', async () => {
    api.cancelAdminMedicineOrder.mockImplementationOnce((_id, reason) => { currentOrder = { ...orderFor('cancelled'), cancellationReason: reason }; return Promise.reject(new TypeError('network')) })
    await mount(detailPath); await click('Cancel order'); await input(host.querySelector('textarea'), 'Server preserved reason'); await acknowledge(); await click('Confirm cancellation')
    expect(host.textContent).toContain('action may have succeeded'); expect(host.textContent).toContain('Server preserved reason')
    expect(button('Cancel order')).toBeUndefined(); expect(api.cancelAdminMedicineOrder).toHaveBeenCalledTimes(1)
  })
  it('does not report success from a malformed mutation response', async () => {
    api.transitionAdminMedicineOrder.mockResolvedValueOnce({ order: { ...orderFor('confirmed'), id: '2' } })
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    expect(host.textContent).toContain('action may have succeeded'); expect(host.textContent).not.toContain('Simulated order status updated')
    expect(api.getAdminMedicineOrder).toHaveBeenCalledTimes(2)
  })
  it('removes stale action controls if authorization is revoked during a mutation', async () => {
    api.transitionAdminMedicineOrder.mockRejectedValueOnce({ status: 403, code: 'ROLE_FORBIDDEN' })
    api.getAdminMedicineOrder.mockResolvedValueOnce({ order: base }).mockRejectedValueOnce({ status: 403 })
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    expect(host.textContent).toContain('Admin access is required'); expect(button('Cancel order')).toBeUndefined()
    expect(button('Advance to Confirmed')).toBeUndefined()
  })
  it('hides stale actions if detail refresh fails after a confirmed mutation', async () => {
    api.getAdminMedicineOrder.mockResolvedValueOnce({ order: base }).mockRejectedValueOnce(new Error('offline'))
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    expect(host.textContent).toContain('Simulated order status updated')
    expect(host.textContent).toContain('Order information could not be loaded')
    expect(button('Advance to Confirmed')).toBeUndefined(); expect(button('Advance to Processing')).toBeUndefined()
  })
  it('aborts account-bound requests and ignores a late mutation response after account switch', async () => {
    const pending = deferred(); api.transitionAdminMedicineOrder.mockReturnValueOnce(pending.promise)
    await mount(detailPath); await click('Advance to Confirmed'); await acknowledge(); await click('Confirm status change')
    await mount(detailPath, 'admin', '2')
    expect(api.transitionAdminMedicineOrder.mock.calls[0][2].aborted).toBe(true)
    await act(async () => pending.resolve({ order: orderFor('confirmed') }))
    expect(host.textContent).not.toContain('Simulated order status updated'); expect(button('Advance to Confirmed')).toBeDefined()
  })
  it('renders list, details, confirmation, validation and success feedback in Hindi', async () => {
    localStorage.setItem('medreach.language', 'hi')
    await mount(); expect(host.textContent).toContain('सिमुलेटेड दवा ऑर्डर प्रबंधित करें'); expect(host.textContent).toContain('ऐतिहासिक काल्पनिक ज़ोरा')
    await follow(detailPath); await click('ऑर्डर रद्द करें'); await acknowledge(); await click('रद्द करने की पुष्टि करें')
    expect(host.textContent).toContain('खाली कारण स्वीकार नहीं है')
    await input(host.querySelector('textarea'), 'काल्पनिक कारण'); await acknowledge(); await click('रद्द करने की पुष्टि करें')
    expect(host.textContent).toContain('सिमुलेटेड ऑर्डर रद्द हो गया')
  })
})
