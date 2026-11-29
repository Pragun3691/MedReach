import { afterEach, describe, expect, it, vi } from 'vitest'
import { cancelAdminMedicineOrder, getAdminMedicineOrder, listAdminMedicineOrders, transitionAdminMedicineOrder } from './api.js'

afterEach(() => vi.unstubAllGlobals())
const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
const id = '9007199254740993'
describe('Admin order API helpers', () => {
  it('uses only supported status/pagination filters and preserves historical strings and buyer identity', async () => {
    const order = { id, totalAmount: '99999999.99', buyer: { id, fullName: 'Fictional Buyer' }, items: [{ medicineName: 'Historical Fictional', unitPrice: '0.10', lineTotal: '0.30' }] }
    const fetch = vi.fn().mockImplementation(() => Promise.resolve(json({ items: [order], total: 1 }))); vi.stubGlobal('fetch', fetch)
    const result = await listAdminMedicineOrders({ status: 'processing', limit: 10, offset: 20, patientId: '99', q: 'not-supported' })
    expect(fetch.mock.calls[0][0]).toBe('/api/admin/medicine-orders?offset=20&limit=10&status=processing')
    expect(fetch.mock.calls[0][1].credentials).toBe('include')
    expect(result.items[0]).toEqual(order)
  })
  it('requests canonical Admin details without calling a clinical or catalog endpoint', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ order: { id, totalAmount: '0.30' } })); vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    expect(await getAdminMedicineOrder(id, signal)).toEqual({ order: { id, totalAmount: '0.30' } })
    expect(fetch.mock.calls[0][0]).toBe(`/api/admin/medicine-orders/${id}`)
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'include', signal })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each(['confirmed', 'processing', 'shipped', 'delivered'])('uses fresh CSRF and the exact PATCH body for %s', async status => {
    const fetch = vi.fn().mockImplementation(path => Promise.resolve(path === '/api/auth/csrf' ? json({ csrfToken: 'admin-order-token' }) : json({ order: { id, status } }))); vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    await transitionAdminMedicineOrder(id, status, signal)
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['/api/auth/csrf', `/api/admin/medicine-orders/${id}/status`])
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'PATCH', signal, credentials: 'include', headers: { 'X-CSRF-Token': 'admin-order-token' } })
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ status })
  })
  it('cancels with a trimmed required reason and fresh CSRF without inventory/allocation fields', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ csrfToken: 'admin-order-token' })).mockResolvedValueOnce(json({ order: { id, status: 'cancelled' } })); vi.stubGlobal('fetch', fetch)
    await cancelAdminMedicineOrder(id, '  Fictional cancellation  ')
    expect(fetch.mock.calls[1][0]).toBe(`/api/admin/medicine-orders/${id}/cancel`)
    expect(fetch.mock.calls[1][1]).toMatchObject({ method: 'POST', credentials: 'include', headers: { 'X-CSRF-Token': 'admin-order-token' } })
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ reason: 'Fictional cancellation' })
  })
  it('rejects invalid identifiers, targets and reasons before fetching', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
    for (const value of ['01', '9223372036854775808', 1]) await expect(getAdminMedicineOrder(value)).rejects.toMatchObject({ status: 404 })
    for (const status of ['placed', 'cancelled', 'unknown']) await expect(transitionAdminMedicineOrder(id, status)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    for (const reason of ['', '   ', 'x'.repeat(1001), null]) await expect(cancelAdminMedicineOrder(id, reason)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    await expect(cancelAdminMedicineOrder('01', 'Demo')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('does not mutate after CSRF failure or abort during token acquisition', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ error: { code: 'CSRF_INVALID' } }, 403)); vi.stubGlobal('fetch', fetch)
    await expect(transitionAdminMedicineOrder(id, 'confirmed')).rejects.toMatchObject({ status: 403, code: 'CSRF_INVALID' })
    expect(fetch).toHaveBeenCalledTimes(1)
    const controller = new AbortController()
    fetch.mockReset().mockImplementation(async () => { controller.abort(); return json({ csrfToken: 'old-token' }) })
    await expect(cancelAdminMedicineOrder(id, 'Demo', controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([401, 403, 404, 409])('preserves the %s error contract without inventing a successful mutation', async status => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: { code: 'MEDICINE_ORDER_STATE_CONFLICT', message: 'safe error' } }, status)))
    await expect(getAdminMedicineOrder(id)).rejects.toMatchObject({ status, code: 'MEDICINE_ORDER_STATE_CONFLICT' })
  })
})
